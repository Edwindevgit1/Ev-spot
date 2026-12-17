"""Fixtures shared by the HTTP action tests. Each test file names its own throwaway database with DATABASE."""

import pytest

from src.test.action_world import World, clean_database, evspot_stub


@pytest.fixture
async def database(request):
    database = await clean_database(request.module.DATABASE)
    yield database
    await database.disconnect()


@pytest.fixture
def evspot():
    stub = evspot_stub()
    yield stub
    stub.close()


@pytest.fixture
async def build(database, evspot):
    worlds = []

    def make(**options):
        worlds.append(World(database, evspot.url, **options))
        return worlds[-1]

    yield make
    for w in worlds:
        await w.client.aclose()


@pytest.fixture
def world(build):
    return build()
