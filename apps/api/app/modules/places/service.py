from __future__ import annotations

from uuid import UUID

from app.models.place import Place, PlaceCategory
from app.modules.places.photos import PhotoClient
from app.providers.base import PlacesProvider, ProviderPlace
from app.repositories.place_repository import PlaceRepository

_RADIUS_BY_CATEGORY: dict[str, int] = {
    PlaceCategory.RESTAURANT.value: 4500,
    PlaceCategory.ENTERTAINMENT.value: 8000,
}


class PlaceNotFoundError(Exception):
    pass


class PlacesProviderUnavailableError(Exception):
    pass


class PlaceService:
    def __init__(
        self,
        repository: PlaceRepository,
        provider: PlacesProvider,
        *,
        photo_client: PhotoClient | None = None,
    ) -> None:
        self.repository = repository
        self.provider = provider
        self.photo_client = photo_client

    async def recommend(
        self,
        *,
        session_id: UUID,
        user_id: UUID,
        category: PlaceCategory,
        latitude: float,
        longitude: float,
        limit: int = 8,
    ) -> list[Place]:
        voted = await self.repository.voted_place_ids(
            session_id=session_id,
            user_id=user_id,
        )
        matches = {m.place_id for m in await self.repository.list_matches(session_id=session_id)}

        radius = _RADIUS_BY_CATEGORY.get(category.value, 6000)
        candidates: list[ProviderPlace] = []
        provider_failed = False
        try:
            candidates = await self.provider.search(
                category=category.value,
                latitude=latitude,
                longitude=longitude,
                radius=radius,
                limit=max(limit * 4, 24),
            )
        except Exception:
            provider_failed = True

        selected: list[Place] = []
        seen_names: set[str] = set()
        for candidate in candidates:
            place = await self._upsert(candidate)
            if place.id in voted or place.id in matches:
                continue
            name = place.name.casefold().strip()
            if name in seen_names:
                continue
            seen_names.add(name)
            selected.append(place)
            if len(selected) >= limit:
                break

        if not selected:
            # Fall back to places already cached in PostgreSQL near this city.
            cached_rows = await self.repository.list_nearby(
                category=category,
                latitude=latitude,
                longitude=longitude,
                limit=max(limit * 4, 32),
            )
            for place in cached_rows:
                if place.id in voted or place.id in matches:
                    continue
                name = place.name.casefold().strip()
                if name in seen_names:
                    continue
                seen_names.add(name)
                selected.append(place)
                if len(selected) >= limit:
                    break

        if not selected and provider_failed:
            raise PlacesProviderUnavailableError(
                "Сервис поиска заведений временно недоступен. Попробуйте обновить подборку через пару секунд."
            )

        if self.photo_client is not None and selected:
            # Real photos (Wikimedia, optional Google) are a bonus on top of
            # the generated cover art. Cap enrichment so it never stalls the feed.
            try:
                import asyncio

                await asyncio.wait_for(self.photo_client.enrich_places(selected), timeout=4.5)
            except Exception:
                pass
        return selected

    async def _upsert(self, candidate: ProviderPlace) -> Place:
        return await self.repository.upsert_place(
            provider="osm",
            provider_id=candidate.provider_id,
            name=candidate.name,
            category=PlaceCategory(candidate.category),
            address=candidate.address,
            city=candidate.city,
            latitude=candidate.latitude,
            longitude=candidate.longitude,
            image_url=candidate.image_url,
            rating=candidate.rating,
            price_level=candidate.price_level,
            cuisine="; ".join(candidate.tags) if candidate.category == PlaceCategory.RESTAURANT.value else None,
            tags=candidate.tags,
            website=candidate.website,
            phone=candidate.phone,
            opening_hours=candidate.opening_hours,
        )

    async def get(self, place_id: UUID) -> Place:
        place = await self.repository.get_by_id(place_id)
        if place is None:
            raise PlaceNotFoundError
        return place