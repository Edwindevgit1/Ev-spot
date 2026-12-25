import { type DynamicModule, Inject, Module } from "@nestjs/common";
import { Collection, type CollectionSpec } from "./collection";
import { DatabaseService } from "./database.service";

export const getCollectionToken = (entity: CollectionSpec): string => `${entity.table}:collection`;

/** For a constructor argument that is a table's `Collection`. Its module imports CollectionsModule.forFeature([entity]). */
export const InjectCollection = (entity: CollectionSpec): ParameterDecorator => Inject(getCollectionToken(entity));

/** Offers the tables a feature uses, each as a `Collection`. */
@Module({})
export class CollectionsModule {
  static forFeature(entities: CollectionSpec[]): DynamicModule {
    const providers = entities.map((entity) => ({ provide: getCollectionToken(entity), inject: [DatabaseService], useFactory: (database: DatabaseService) => new Collection(entity, database) }));
    return { module: CollectionsModule, providers, exports: providers.map((p) => p.provide) };
  }
}
