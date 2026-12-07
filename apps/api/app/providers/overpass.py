from __future__ import annotations

import asyncio
import logging
import math
import re
import time
from typing import Any

import httpx

from app.models.place import PlaceCategory
from app.providers.base import ProviderPlace, PlacesProvider

logger = logging.getLogger("app.places")

# Curated OpenStreetMap tag sets per search category.
_RESTAURANT_TAGS: dict[str, set[str]] = {
    "amenity": {
        "restaurant",
        "fast_food",
        "cafe",
        "bar",
        "pub",
        "food_court",
        "ice_cream",
    },
}
_ENTERTAINMENT_TAGS: dict[str, set[str]] = {
    "amenity": {"nightclub", "casino", "arts_centre", "cinema", "theatre", "planetarium"},
    "leisure": {
        "cinema",
        "theatre",
        "nightclub",
        "bowling_alley",
        "escape_game",
        "amusement_arcade",
        "sports_centre",
        "swimming_pool",
        "dance",
    },
    "tourism": {"museum", "attraction", "theme_park", "aquarium", "zoo", "gallery"},
}

_CATEGORY_TAGS: dict[str, dict[str, set[str]]] = {
    PlaceCategory.RESTAURANT.value: _RESTAURANT_TAGS,
    PlaceCategory.ENTERTAINMENT.value: _ENTERTAINMENT_TAGS,
}

_NOMINATIM_QUERIES: dict[str, tuple[str, ...]] = {
    PlaceCategory.RESTAURANT.value: ("restaurant", "cafe", "bar"),
    PlaceCategory.ENTERTAINMENT.value: ("cinema", "museum", "theatre", "bowling", "park"),
}

_WHITELISTED_EXTRAS = re.compile(r"^[A-Za-z0-9_./\-,: ]*$")

# In-memory geo-cell cache: avoids hammering Overpass/Nominatim on consecutive
# batches or retries in the same city/room.
_GEO_CACHE_TTL_SECONDS = 600.0
_GEO_CACHE: dict[tuple[str, float, float], tuple[float, list[ProviderPlace]]] = {}


class OverpassProvider(PlacesProvider):
    """Keyless places search on top of OpenStreetMap Overpass mirrors with
    an automatic Nominatim bounded-viewbox fallback."""

    ENDPOINTS: tuple[str, ...] = (
        "https://overpass.openstreetmap.fr/api/interpreter",
        "https://overpass-api.de/api/interpreter",
    )
    ENDPOINT = ENDPOINTS[0]
    NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"

    def __init__(self) -> None:
        self._client = httpx.AsyncClient(
            timeout=httpx.Timeout(12.0, connect=4.0),
            headers={"User-Agent": "TasteSync/2.0 (https://github.com/MrNeBwa/TasteSync)"},
        )

    async def close(self) -> None:
        await self._client.aclose()

    @staticmethod
    def _regex(tags: set[str]) -> str:
        return "^(" + "|".join(sorted(tags)) + ")$"

    @staticmethod
    def _build_query(*, category: str, latitude: float, longitude: float, radius: int, limit: int) -> str:
        tag_groups = _CATEGORY_TAGS[category]
        clauses: list[str] = []
        for key, values in tag_groups.items():
            clauses.append(
                f'nwr["{key}"~"{OverpassProvider._regex(values)}"](around:{radius},{latitude},{longitude});'
            )
        body = "".join(clauses)
        return (
            "[out:json][timeout:10];("
            + body
            + ");out center tags "
            + str(max(50, min(limit, 150)))
            + ";"
        )

    async def _request(self, query: str) -> dict[str, Any]:
        last_error: Exception | None = None
        for endpoint in self.ENDPOINTS:
            try:
                response = await self._client.post(
                    endpoint,
                    data={"data": query},
                    headers={"Content-Type": "application/x-www-form-urlencoded"},
                )
                if response.status_code >= 400:
                    response.raise_for_status()
                content_type = response.headers.get("content-type", "")
                if "json" not in content_type and not response.text.lstrip().startswith("{"):
                    raise ValueError(f"Non-JSON response from {endpoint}")
                data = response.json()
                if isinstance(data, dict) and "elements" in data:
                    return data
                raise ValueError(f"Unexpected payload from {endpoint}")
            except (httpx.TimeoutException, httpx.NetworkError, httpx.HTTPStatusError, ValueError) as exc:
                logger.warning("Overpass mirror %s failed (%s: %s)", endpoint, type(exc).__name__, exc)
                last_error = exc
        assert last_error is not None
        raise last_error

    async def _search_nominatim(
        self,
        *,
        category: str,
        latitude: float,
        longitude: float,
        radius: int,
        limit: int,
    ) -> list[ProviderPlace]:
        """Fallback search via OpenStreetMap Nominatim bounded viewbox."""
        dlat = max(0.03, radius / 111_000.0)
        cos_lat = max(0.2, math.cos(math.radians(latitude)))
        dlon = max(0.04, radius / (111_000.0 * cos_lat))
        viewbox = f"{longitude - dlon:.5f},{latitude + dlat:.5f},{longitude + dlon:.5f},{latitude - dlat:.5f}"

        queries = _NOMINATIM_QUERIES.get(category, ("attraction",))
        per_query = max(8, min(15, (limit // len(queries)) + 5))

        async def fetch_one(term: str) -> list[dict[str, Any]]:
            try:
                resp = await self._client.get(
                    self.NOMINATIM_URL,
                    params={
                        "q": term,
                        "format": "jsonv2",
                        "bounded": "1",
                        "viewbox": viewbox,
                        "limit": str(per_query),
                        "addressdetails": "1",
                        "extratags": "1",
                        "accept-language": "ru",
                    },
                )
                if resp.status_code >= 400:
                    return []
                payload = resp.json()
                return payload if isinstance(payload, list) else []
            except Exception:
                return []

        batches = await asyncio.gather(*(fetch_one(term) for term in queries))
        places: list[ProviderPlace] = []
        seen_ids: set[str] = set()
        seen_places: set[tuple[str, float, float]] = set()

        for batch in batches:
            for item in batch:
                mapped = self._map_nominatim_item(item, category=category)
                if mapped is None or mapped.provider_id in seen_ids:
                    continue
                identity = (
                    mapped.name.casefold().strip(),
                    round(mapped.latitude, 4),
                    round(mapped.longitude, 4),
                )
                if identity in seen_places:
                    continue
                seen_ids.add(mapped.provider_id)
                seen_places.add(identity)
                places.append(mapped)
                if len(places) >= limit:
                    return places
        return places

    @staticmethod
    def _map_nominatim_item(item: dict[str, Any], *, category: str) -> ProviderPlace | None:
        name = OverpassProvider._clean(item.get("name"), max_len=300)
        if not name:
            return None
        try:
            lat = float(item["lat"])
            lon = float(item["lon"])
        except (KeyError, TypeError, ValueError):
            return None

        osm_type = str(item.get("osm_type") or "node")
        osm_id = item.get("osm_id") or item.get("place_id")
        if not osm_id:
            return None

        addr = item.get("address") if isinstance(item.get("address"), dict) else {}
        extra = item.get("extratags") if isinstance(item.get("extratags"), dict) else {}

        city = OverpassProvider._clean(
            addr.get("city") or addr.get("town") or addr.get("village") or addr.get("state"),
            max_len=160,
        )
        road = addr.get("road") or addr.get("pedestrian") or addr.get("square")
        house = addr.get("house_number")
        address_parts = [p for p in (road, house) if p]
        address = ", ".join(address_parts)
        if city and city.lower() not in address.lower():
            address = f"{address}, {city}" if address else city
        address = OverpassProvider._clean(address)

        raw_type = str(item.get("type") or "").replace("_", " ").strip()
        tags: list[str] = []
        if category == PlaceCategory.RESTAURANT.value and extra.get("cuisine"):
            tags = [t.strip() for t in str(extra["cuisine"]).split(";") if t.strip()]
        elif raw_type and raw_type != "yes":
            tags = [raw_type.title()]
        tags = [t for t in tags if _WHITELISTED_EXTRAS.match(t) and len(t) <= 40][:4]

        website = OverpassProvider._clean(
            OverpassProvider._first_tag(extra, "website", "contact:website", "url"),
            max_len=1000,
        )
        phone = OverpassProvider._clean(
            OverpassProvider._first_tag(extra, "phone", "contact:phone", "contact:mobile"),
            max_len=60,
        )
        opening_hours = OverpassProvider._clean(extra.get("opening_hours"), max_len=1000)
        image_url = OverpassProvider._clean(extra.get("image"), max_len=1000)

        return ProviderPlace(
            provider_id=f"{osm_type}/{osm_id}",
            name=name,
            category=category,
            address=address,
            city=city,
            latitude=lat,
            longitude=lon,
            image_url=image_url,
            rating=None,
            price_level=None,
            tags=tags,
            website=website,
            phone=phone,
            opening_hours=opening_hours,
        )

    @staticmethod
    def _clean(value: str | None, *, max_len: int = 500) -> str | None:
        if not value:
            return None
        value = value.strip().replace("\n", " ").replace("\r", " ")
        value = re.sub(r"\s{2,}", " ", value)
        if not value or len(value) > max_len:
            return None
        return value

    @staticmethod
    def _first_tag(tags: dict[str, str], *keys: str) -> str | None:
        for key in keys:
            if tags.get(key):
                return tags[key].strip()
        return None

    @staticmethod
    def _build_address(tags: dict[str, str]) -> str | None:
        parts = [
            tags.get("addr:street"),
            tags.get("addr:house_number"),
        ]
        city = tags.get("addr:city") or tags.get("addr:town") or tags.get("addr:village")
        joined = ", ".join(part for part in parts if part)
        if city and city.lower() not in joined.lower():
            joined = f"{joined}, {city}" if joined else city
        return OverpassProvider._clean(joined) or None

    @staticmethod
    def _map_element(element: dict[str, Any]) -> ProviderPlace | None:
        tags = element.get("tags")
        if not isinstance(tags, dict):
            return None
        name = OverpassProvider._clean(tags.get("name"), max_len=300)
        if not name:
            return None

        if element.get("lat") is not None:
            lat = float(element["lat"])
            lon = float(element["lon"])
        else:
            center = element.get("center")
            if not isinstance(center, dict) or center.get("lat") is None:
                return None
            lat = float(center["lat"])
            lon = float(center["lon"])

        category = (
            PlaceCategory.RESTAURANT.value
            if tags.get("amenity") in _RESTAURANT_TAGS["amenity"]
            else PlaceCategory.ENTERTAINMENT.value
        )

        extra_tags: list[str] = []
        if category == PlaceCategory.RESTAURANT.value:
            if tags.get("cuisine"):
                extra_tags = [t.strip() for t in tags["cuisine"].split(";") if t.strip()]
        else:
            kind = OverpassProvider._first_tag(tags, "leisure", "tourism", "amenity") or tags.get("sport")
            if kind:
                extra_tags = [kind.replace("_", " ").title()]
        extra_tags = [t for t in extra_tags if _WHITELISTED_EXTRAS.match(t) and len(t) <= 40][:4]

        rating: float | None = None
        raw_rating = OverpassProvider._first_tag(tags, "rating", "stars", "stars:michelin")
        if raw_rating:
            try:
                parsed = float(raw_rating.replace(",", "."))
                if 0 <= parsed <= 10:
                    rating = round(parsed, 1)
            except ValueError:
                rating = None

        website = OverpassProvider._clean(
            OverpassProvider._first_tag(tags, "website", "contact:website", "contact:web", "url"),
            max_len=1000,
        )
        phone = OverpassProvider._clean(
            OverpassProvider._first_tag(tags, "phone", "contact:phone", "contact:mobile"),
            max_len=60,
        )
        opening_hours = OverpassProvider._clean(
            OverpassProvider._first_tag(tags, "opening_hours", "opening_hours:covid19"),
            max_len=1000,
        )
        price_level = OverpassProvider._clean(tags.get("price_range"), max_len=20)
        image_url = OverpassProvider._clean(
            OverpassProvider._first_tag(tags, "image", "image:0", "photo", "contact:pinterest"),
            max_len=1000,
        )

        return ProviderPlace(
            provider_id=f"{element.get('type', 'node')}/{element['id']}",
            name=name,
            category=category,
            address=OverpassProvider._build_address(tags),
            city=OverpassProvider._clean(tags.get("addr:city") or tags.get("addr:town"), max_len=160),
            latitude=lat,
            longitude=lon,
            image_url=image_url,
            rating=rating,
            price_level=price_level,
            tags=extra_tags,
            website=website,
            phone=phone,
            opening_hours=opening_hours,
        )

    async def search(
        self,
        *,
        category: str,
        latitude: float,
        longitude: float,
        radius: int,
        limit: int,
    ) -> list[ProviderPlace]:
        cache_key = (category, round(latitude, 2), round(longitude, 2))
        now = time.monotonic()
        cached = _GEO_CACHE.get(cache_key)
        if cached and now - cached[0] < _GEO_CACHE_TTL_SECONDS and cached[1]:
            return cached[1][:limit]

        query = self._build_query(
            category=category,
            latitude=latitude,
            longitude=longitude,
            radius=radius,
            limit=limit,
        )
        places: list[ProviderPlace] = []
        try:
            payload = await self._request(query)
            seen: set[str] = set()
            seen_places: set[tuple[str, float, float]] = set()
            for element in payload.get("elements", []):
                mapped = self._map_element(element)
                if mapped is None or mapped.provider_id in seen:
                    continue
                identity = (
                    mapped.name.casefold().strip(),
                    round(mapped.latitude, 4),
                    round(mapped.longitude, 4),
                )
                if identity in seen_places:
                    continue
                seen.add(mapped.provider_id)
                seen_places.add(identity)
                places.append(mapped)
                if len(places) >= limit:
                    break
        except Exception as exc:
            logger.warning(
                "All Overpass mirrors failed (%s: %s); falling back to Nominatim search",
                type(exc).__name__,
                exc,
            )

        if not places:
            places = await self._search_nominatim(
                category=category,
                latitude=latitude,
                longitude=longitude,
                radius=radius,
                limit=limit,
            )

        if places:
            _GEO_CACHE[cache_key] = (now, places)
        return places[:limit]
