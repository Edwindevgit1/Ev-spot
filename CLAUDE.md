# EV Spot

## Architecture: follow brocoders/nestjs-boilerplate

The NestJS services (`*-service/`) follow the Hexagonal (ports and adapters) architecture of
https://github.com/brocoders/nestjs-boilerplate (see its `docs/architecture.md`). Follow it for all new and changed code in
those services. `api-gateway`, `agent-service` (Python) and `client` are not NestJS and keep their own structure.

Each module:

```text
src/<module>/
  domain/<entity>.ts                 business entity, no database or framework dependencies
  dto/                               request and response shapes
  infrastructure/persistence/
    <name>.repository.ts             port: what the business logic may ask of the database
    document/ or relational/         adapter, for MongoDB or PostgreSQL
      entities/                      database schema (*.schema.ts) or entity (*.entity.ts)
      mappers/                       database record <-> domain entity
      repositories/                  implements the port
      <kind>-persistence.module.ts   binds the port to the adapter
  <module>.controller.ts             HTTP only
  <module>.service.ts                business logic, depends on the port
  <module>.module.ts
```

Rules:

- Services and domain code never import a schema, an entity or a database library. They use the repository port.
- Database records become domain entities in the mapper, and nowhere else.
- Repository methods do one thing each (`findByEmail`, `findByIds`), not one universal `find(condition)`.
- Other outside systems (mail, file upload, another service) also go under `infrastructure/`, behind a port.
- A service uses one database. Do not add the second adapter unless asked.
- Before adding a module, look at an existing one such as `station-service/src/stations/` and match it.
