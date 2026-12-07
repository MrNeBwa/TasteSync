from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel

from app.models.room import RoomStatus, RoomTask
from app.modules.movies.schemas import MovieResponse
from app.modules.places.schemas import PlaceResponse


class HistoryRoomItem(BaseModel):
    room_id: UUID
    room_name: str
    room_code: str
    room_status: RoomStatus
    room_task: RoomTask = RoomTask.MOVIES
    created_at: datetime
    member_count: int
    matched_movies: list[MovieResponse] = []
    matched_places: list[PlaceResponse] = []


class HistoryResponse(BaseModel):
    items: list[HistoryRoomItem]
