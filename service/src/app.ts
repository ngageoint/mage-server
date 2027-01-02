import environment from './environment/env';
import { MongooseIdentityProviderRepository, MongooseAuthenticationBindingRepository, LegacyAuthenticationConfigurationModel, LegacyAuthenticationModel } from './ingress/ingress.adapters.db.mongoose'
import { EnrollmentAppLayer, EnrollmentRoutes } from './ingress/ingress.enrollment.adapters.controllers.web'
import { createEnrollLocalUserByProxyOperation } from './ingress/ingress.enrollment.app.impl'
import { IdentityProviderRepository, AuthenticationBindingRepository } from './ingress/ingress.entities'
import { AssignTeamMember, createEnrollmentService, AssignEventParticipant, RemoveUser } from './ingress/ingress.services.impl'
import {
  createLocalIdpModels,
  LocalIdpAccountModel,
  LocalIdpSecurityPolicyModel,
  MongooseLocalIdpRepository
} from './local-idp/local-idp.adapters.db.mongoose'
import { LocalIdpRepository } from './local-idp/local-idp.entities'
import { createLocalIdentityProviderService } from './local-idp/local-idp.services.impl'
import { MageLocalIdentityProviderService } from './local-idp/local-idp.services.api'
import log from './logger';
import { Logger } from './entities/entities.logging';
import {
  InjectableServices,
  integratePluginHooks
} from './main.impl/main.impl.plugins';
import httpLib from 'http';
import fs from 'fs-extra';
import mongoose from 'mongoose';
import express from 'express';
import util from 'util';
import {
  MongooseFeedServiceTypeRepository,
  FeedServiceTypeIdentityModel,
  MongooseFeedServiceRepository,
  FeedServiceModel,
  MongooseFeedRepository,
  FeedModel
} from './adapters/feeds/adapters.feeds.db.mongoose';
import { waitForDefaultMongooseConnection } from './adapters/adapters.db.mongoose';
import {
  FeedServiceTypeRepository,
  FeedServiceRepository,
  FeedRepository
} from './entities/feeds/entities.feeds';
import * as feedsApi from './app.api/feeds/app.api.feeds';
import * as feedsImpl from './app.impl/feeds/app.impl.feeds';
import * as eventsApi from './app.api/events/app.api.events';
import * as eventsImpl from './app.impl/events/app.impl.events';
import * as eventAclApi from './app.api/events/app.api.events.acl';
import * as eventAclImpl from './app.impl/events/app.impl.events.acl';
import * as observationsApi from './app.api/observations/app.api.observations';
import * as observationsImpl from './app.impl/observations/app.impl.observations';
import * as observationsArchiveImpl from './app.impl/observations/app.impl.observations.archive';
import * as observationsSearchImpl from './app.impl/observations/app.impl.observations.search';
import { SearchIndexAppLayer, SearchIndexRoutes } from './adapters/observations/adapters.observations.search.controllers.web';
import { SearchIndexPermissionsServiceImpl } from './permissions/permissions.observations.search';
import { MongooseObservationSearchRepository, ObservationSearchModel } from './adapters/observations/adapters.observations.search.db.mongoose';
import { PreFetchedUserRoleFeedsPermissionService } from './permissions/permissions.feeds';
import { FeedsRoutes } from './adapters/feeds/adapters.feeds.controllers.web';
import { ensureEventScope, eventScopeKey, WebAppRequestFactory } from './adapters/adapters.controllers.web';
import { AppRequest, AppRequestContext, logPermissionDenials } from './app.api/app.api.global';
import SimpleIdFactory from './adapters/adapters.simple_id_factory';
import {
  JsonSchemaService,
  JsonValidator,
  JSONSchema4
} from './entities/entities.json_types';
import {
  MageEventModel,
  MongooseMageEventRepository
} from './adapters/events/adapters.events.db.mongoose';
import { MageEventId, MageEventRepository } from './entities/events/entities.events'
import { EventFeedsRoutes } from './adapters/events/adapters.events.controllers.web';
import { EventAclRoutes } from './adapters/events/adapters.events.acl.controllers.web';
import { MongooseEventAclRepository } from './adapters/events/adapters.events.acl.db.mongoose';
import { EventAclRepository } from './entities/events/entities.events.acl';
import {
  MongooseStaticIconRepository,
  StaticIconModel
} from './adapters/icons/adapters.icons.db.mongoose';
import { StaticIconRepository } from './entities/icons/entities.icons';
import { FileSystemIconContentStore } from './adapters/icons/adapters.icons.content_store.file_system';
import {
  StaticIconRoutes,
  StaticIconsAppLayer
} from './adapters/icons/adapters.icons.controllers.web';
import {
  ListStaticIcons,
  GetStaticIcon,
  GetStaticIconContent,
  CreateStaticIcon
} from './app.impl/icons/app.impl.icons';
import { RoleBasedStaticIconPermissionService } from './permissions/permissions.icons';
import { PluginUrlScheme } from './adapters/url_schemes/adapters.url_schemes.plugin';
import { WebUIPluginRoutes } from './adapters/web_ui_plugins/adapters.web_ui_plugins.controllers.web';
import {
  InitPluginHook,
  InjectionToken,
  PluginStateRepositoryToken
} from './plugins.api';
import { MageEventRepositoryToken } from './plugins.api/plugins.api.events';
import {
  FeedRepositoryToken,
  FeedServiceRepositoryToken,
  FeedServiceTypeRepositoryToken,
  FeedsAppServiceTokens
} from './plugins.api/plugins.api.feeds';
import { UserRepositoryToken } from './plugins.api/plugins.api.users';
import { StaticIconRepositoryToken } from './plugins.api/plugins.api.icons';
import {
  UserModel,
  MongooseUserRepository
} from './adapters/users/adapters.users.db.mongoose';
import { UserRepository, UserExpanded, UserId } from './entities/users/entities.users'
import { EnvironmentService } from './entities/systemInfo/entities.systemInfo';
import {
  WebRoutesHooks,
  GetAppRequestContext
} from './plugins.api/plugins.api.web';
import {
  UsersAppLayer,
  UsersRoutes
} from './adapters/users/adapters.users.controllers.web';
import { createSearchUsersOperation } from './app.impl/users/app.impl.users'
import { RoleBasedUsersPermissionService, RoleBasedUserPreferencesPermissionService } from './permissions/permissions.users';
import { UserPreferencesAppLayer, UserPreferencesRoutes } from './adapters/preferences/adapters.preferences.controllers.web';
import { GetEventPreferences } from './app.impl/preferences/app.impl.preferences';
import { UserPreferenceRepository } from './entities/users/entities.users';
import { MongoosePreferenceRepository, UserPreferenceModel } from './adapters/preferences/adapters.preferences.db.mongoose';
import { MongoosePluginStateRepository } from './adapters/plugins/adapters.plugins.db.mongoose';
import path from 'path';
import { Locale, parseAcceptLanguageHeader } from './entities/entities.i18n'
import { ObservationRoutes } from './adapters/observations/adapters.observations.controllers.web';
import { AnonymousUser, UserWithRole } from './permissions/permissions.role-based.base';
import {
  AttachmentStore,
  ObservationRepositoryForEvent,
  ObservationSearchRepository
} from './entities/observations/entities.observations';
import { createObservationRepositoryFactory } from './adapters/observations/adapters.observations.db.mongoose';
import {
  FileSystemAttachmentStoreInitError,
  initializeAttachmentStore
} from './adapters/observations/adapters.observations.attachment_store.file_system';
import {
  AttachmentStoreToken,
  ObservationRepositoryToken,
  ObservationSearchRepositoryToken
} from './plugins.api/plugins.api.observations';
import {
  GetDbConnection,
  MongooseDbConnectionToken
} from './plugins.api/plugins.api.db';
import { EventEmitter } from 'events';
import { EnvironmentServiceImpl } from './adapters/systemInfo/adapters.systemInfo.service';
import { ApiVersion, SystemInfoAppLayer } from './app.api/systemInfo/app.api.systemInfo';
import { CreateReadSystemInfo } from './app.impl/systemInfo/app.impl.systemInfo';
import Settings from './models/setting';
import Authentication from './models/authentication';
import AuthenticationConfiguration from './models/authenticationconfiguration';
import AuthenticationConfigurationTransformer from './transformers/authenticationconfiguration';
import { SystemInfoRoutes } from './adapters/systemInfo/adapters.systemInfo.controllers.web';
import { RoleBasedSystemInfoPermissionService } from './permissions/permissions.systemInfo';
import {
  SettingsAppLayer,
  SettingsRoutes
} from './adapters/settings/adapters.settings.controllers.web';
import {
  MongooseSettingsRepository,
  SettingsModel
} from './adapters/settings/adapters.settings.db.mongoose';
import {
  FetchMapSettings,
  UpdateMapSettings
} from './app.impl/settings/app.impl.settings';
import { RoleBasedMapPermissionService } from './permissions/permissions.settings';
import { SettingRepository } from './entities/settings/entities.settings';
import { MongooseTeamRepository, TeamModel } from './adapters/teams/adapters.teams.db.mongoose'
import { NextTeamsRoutes, TeamRoutes, TeamsAppLayer } from './adapters/teams/adapters.teams.controllers.web'
import { TeamId, TeamRepository } from './entities/teams/entities.teams'
import { RoleBasedTeamsPermissionService } from './permissions/permissions.teams'
import { SearchTeams } from './app.impl/teams/app.impl.teams'
import * as teamAclImpl from './app.impl/teams/app.impl.teams.acl'
import * as exportsImpl from './app.impl/exports/app.impl.exports';
import { ExportModel, MongooseExportsRepository } from './adapters/exports/adapters.exports.db.mongoose';
import { ExportFormat, ExportsRepository, ExportStore } from './entities/exports/entities.exports';
import { RoleBasedExportsPermissionService } from './permissions/permissions.exports';
import { ExportAppLayer, ExportRoutes, MyExportRoutes } from './adapters/exports/adapters.exports.controllers.web';
import { MongooseUserLocationRepository, UserLocationModel } from './adapters/locations/adapters.locations.db.mongoose';
import { MongooseRecentUserLocationsRepository, RecentUserLocationModel, RecentUserLocationsModel } from './adapters/locations/adapters.locations.recent.db.mongoose';
import { RecentUserLocationsRepository, UserLocationRepository } from './entities/locations/entities.locations';
import * as locationsApi from './app.api/locations/app.api.locations';
import * as locationsImpl from './app.impl/locations/app.impl.locations';
import { UserLocationPermissionServiceImpl } from './permissions/permissions.locations';
import { UserLocationRoutes } from './adapters/locations/adapters.locations.controllers.web';
import { MongooseRoleRepository, RoleModel } from './adapters/roles/adapters.roles.db.mongoose';
import { RoleRepository } from './entities/authorization/entities.authorization';
import * as rolesApi from './app.api/roles/app.api.roles';
import * as rolesImpl from './app.impl/roles/app.impl.roles';
import { RolePermissionServiceImpl } from './permissions/permissions.roles';
import { RoleRoutes } from './adapters/roles/adapters.roles.controllers.web';
import { FileSystemExportContentStore } from './adapters/exports/adapters.export_store.file_system';
import { ExportArchiveTask } from './adapters/exports/adapters.export_archive.task';
import { CsvExportTransform } from './app.impl/exports/app.impl.exports.csv';
import { DevicesRepository } from './entities/devices/entities.devices';
import { DeviceModel, MongooseDeviceRepository } from './adapters/devices/adapters.devices.db.mongoose';
import { KmlExportTransform } from './app.impl/exports/app.impl.exports.kml';
import { MongooseObservationIconRepository, ObservationIconModel } from './adapters/observations/adapters.observations.icons.db.mongoose';
import { ObservationIconContentStore, ObservationIconRepository } from './entities/observations/entities.observations.icons';
import { FileSystemObservationIconContentStore } from './adapters/observations/adapters.observations.icon.file_system';
import { FileSystemUserIconContentStore } from './adapters/users/adapters.users.icons.file_system';
import { UserIconContentStore } from './entities/users/entities.users';
import { GeoJsonExportTransform } from './app.impl/exports/app.impl.exports.geojson';
import { GeoPackageExportTransform } from './app.impl/exports/app.impl.exports.geopackage';
import { AttachmentHook, setAttachmentHooks } from './plugins.api/plugins.api.attachments';
import { startAttachmentProcessing } from './main.impl/main.impl.attachment_processing';

export interface MageService {
  webController: express.Application;
  server: httpLib.Server;
  open(): this;
}

export interface Task {
  run(): Promise<void>;
  /**
   * If true, the task runs without the boot sequence waiting for it to
   * complete.  Use this for tasks that could take a long time, such as a
   * catch-up job over all existing data, so server startup is not blocked.
   */
  background?: boolean;
}

/**
 * The Express Application will emit this event when the app is ready
 * to receive requests.
 */
export const MageReadyEvent = 'comingOfMage'
export type BootConfig = {
  plugins: {
    /**
     * An array of service plugin package names
     */
    servicePlugins?: string[]
    /**
     * An array of web app plugin package names
     */
    webUIPlugins?: string[]
  }
}

const DomainEvents = new EventEmitter({ captureRejections: true })
  .on('error', (err: unknown) => console.error('uncaught error in domain event handler:', err))

let service: MageService | null = null

export const boot = async function(config: BootConfig): Promise<MageService> {
  if (service) {
    return service as MageService
  }

  const mongooseLogger = log.mongooseLogger;

  mongoose.set('debug', function(
    collection: any,
    method: any,
    ...methodArgs: any[]
  ) {
    const formatter = (arg: any): string => {
      return util
        .inspect(arg, false, 10, true)
        .replace(/\n/g, '')
        .replace(/\s{2,}/g, ' ');
    };

    mongooseLogger.debug(
      `${collection}.${method}(${methodArgs.map(formatter).join(', ')})`
    );
  });

  mongoose.Error.messages.general.required = '{PATH} is required.';

  log.info('Starting Mage Server ...');

  logPermissionDenials(log.child({ component: 'permissions' }));

  // Create directory for storing media attachments
  const attachmentBase = environment.attachmentBaseDirectory;
  log.info(`creating attachments directory at ${attachmentBase}`);
  try {
    await fs.mkdirp(attachmentBase);
  } catch (err) {
    log.error(`error creating attachments directory ${attachmentBase}: `, err);
    throw err;
  }

  const iconBase = environment.iconBaseDirectory;
  log.info(`creating icon directory at ${iconBase}`);
  try {
    await fs.mkdirp(iconBase);
  } catch (err) {
    log.error(`error creating icon directory ${iconBase}: `, err);
    throw err;
  }

  const dbLayer = await initDatabase();
  const repos = await initRepositories(dbLayer, config);
  const tasks = initTasks(repos, log.child({ component: 'export-archive' }));
  const attachmentHooks: AttachmentHook[] = [];
  const appLayer = await initAppLayer(dbLayer, repos, attachmentHooks);
  const { webController, addPluginRoutes } = await initWebLayer(
    repos,
    appLayer,
    config.plugins?.webUIPlugins || []
  );

  const routesForPluginId: { [pluginId: string]: WebRoutesHooks } = {};
  const collectPluginRoutesToSort = (
    pluginId: string,
    initPluginRoutes: WebRoutesHooks
  ): void => {
    routesForPluginId[pluginId] = initPluginRoutes;
  };

  // Hooks by plugin
  const attachmentHooksByPluginId: { [pluginId: string]: AttachmentHook[] } = {};
  const collectAttachmentHooks = (
    pluginId: string,
    attachmentHooks: AttachmentHook[]
  ): void => {
    attachmentHooksByPluginId[pluginId] = attachmentHooks;
  };

  const globalScopeServices = new Map<InjectionToken<any>, any>([
    [FeedServiceTypeRepositoryToken, repos.feeds.serviceTypeRepo],
    [FeedServiceRepositoryToken, repos.feeds.serviceRepo],
    [FeedRepositoryToken, repos.feeds.feedRepo],
    [MageEventRepositoryToken, repos.events.eventRepo],
    [ObservationRepositoryToken, repos.observations.obsRepoFactory],
    [ObservationSearchRepositoryToken, repos.observations.searchRepo],
    [AttachmentStoreToken, repos.observations.attachmentStore],
    [StaticIconRepositoryToken, repos.icons.staticIconRepo],
    [UserRepositoryToken, repos.users.userRepo],
    [FeedsAppServiceTokens.CreateFeed, appLayer.feeds.createFeed],
    [FeedsAppServiceTokens.UpdateFeed, appLayer.feeds.updateFeed],
    [FeedsAppServiceTokens.DeleteFeed, appLayer.feeds.deleteFeed]
  ]);

  for (const pluginId of config.plugins?.servicePlugins || []) {
    console.info(`loading plugin ${pluginId}...`);
    const pluginScopeServices = new Map<InjectionToken<any>, any>();

    const injectService: InjectableServices = <Service>(
      token: InjectionToken<Service>
    ) => {
      // TODO: hack for now but could be better
      if (token === PluginStateRepositoryToken) {
        let stateRepo = pluginScopeServices.get(PluginStateRepositoryToken);
        if (!stateRepo) {
          stateRepo = new MongoosePluginStateRepository(pluginId, mongoose);
          pluginScopeServices.set(PluginStateRepositoryToken, stateRepo);
        }
        return stateRepo;
      } else if (token === MongooseDbConnectionToken) {
        return dbLayer.connectionFactoryForPlugin(pluginId);
      }
      return globalScopeServices.get(token);
    };

    try {
      /*
      TODO: may need to switch to require.resolve() or custom api to load
      modules from a different plugins folder to properly support
      docker/container deployments with a base mage instance image and an
      externally-mounted plugins directory.
      */
      const initPlugin: InitPluginHook = await import(pluginId);
      await integratePluginHooks(
        pluginId,
        initPlugin,
        injectService,
        collectPluginRoutesToSort,
        collectAttachmentHooks,
        DomainEvents
      );
    } catch (err) {
      console.error(`error loading plugin ${pluginId}`, err);
    }
  }

  // Flatten hooks in array. Mutates the array declared earlier (not a
  // reassignment) so the reference already passed into storeAttachmentContent
  // reflects these contents once real requests start coming in.
  attachmentHooks.push(...Object.values(attachmentHooksByPluginId).flat())
  setAttachmentHooks(attachmentHooks)

  // Start the background job that finds attachments staged by
  // storeAttachmentContent and runs them through the now-final attachmentHooks
  // list. Core-owned (not tied to any one plugin's init()), since it must run
  // hooks contributed by any enabled plugin.
  startAttachmentProcessing(repos.observations.obsRepoFactory, repos.observations.attachmentStore, attachmentHooks, console);

  const pluginRoutePathsDescending = Object.keys(routesForPluginId)
    .sort()
    .reverse();

  for (const pluginId of pluginRoutePathsDescending) {
    addPluginRoutes(pluginId, routesForPluginId[pluginId]);
  }

  for (const task of tasks) {
    if (task.background) {
      task.run();
    } else {
      await task.run();
    }
  }

  const server = httpLib.createServer(webController);
  service = {
    webController,
    server,
    open(): MageService {
      server.listen(environment.port, environment.address, () => {
        log.info(
          `Mage Server listening at address ${environment.address} on port ${environment.port}`
        );
        webController.emit(MageReadyEvent, service);
      });
      return this;
    }
  };

  return service;
};

type DatabaseLayer = {
  conn: mongoose.Connection
  connectionFactoryForPlugin: (pluginId: string) => GetDbConnection
  ingress: {
    identityProvider: LegacyAuthenticationConfigurationModel
    authentication: LegacyAuthenticationModel
  }
  localIdp: {
    securityPolicy: LocalIdpSecurityPolicyModel
    account: LocalIdpAccountModel
  }
  devices: {
    device: DeviceModel
  }
  feeds: {
    feedServiceTypeIdentity: FeedServiceTypeIdentityModel
    feedService: FeedServiceModel
    feed: FeedModel
  }
  teams: {
    teamModelLib: typeof import('./models/team')
    team: TeamModel
  }
  events: {
    event: MageEventModel
  }
  exports: {
    export: ExportModel
  }
  icons: {
    staticIcon: StaticIconModel
  }
  users: {
    user: UserModel
    preference: UserPreferenceModel
  }
  observations: {
    icons: ObservationIconModel
    search: ObservationSearchModel
  }
  locations: {
    location: UserLocationModel
    recentLocation: RecentUserLocationsModel
  }
  roles: {
    role: RoleModel
  }
  settings: {
    setting: SettingsModel
  }
}

type AppLayer = {
  enrollment: EnrollmentAppLayer
  localIdp: MageLocalIdentityProviderService
  events: {
    addFeedToEvent: eventsApi.AddFeedToEvent
    listEventFeeds: eventsApi.ListEventFeeds
    removeFeedFromEvent: eventsApi.RemoveFeedFromEvent
    fetchFeedContent: feedsApi.FetchFeedContent
    listEventAcl: eventAclApi.ListEventAcl
    setEventAclRole: eventAclApi.SetEventAclRole
    removeEventAclUser: eventAclApi.RemoveEventAclUser
  }
  observations: {
    readObservation: observationsApi.ReadObservation
    readObservations: observationsApi.ReadObservations
    allocateObservationId: observationsApi.AllocateObservationId
    saveObservation: observationsApi.SaveObservation
    storeAttachmentContent: observationsApi.StoreAttachmentContent
    readAttachmentContent: observationsApi.ReadAttachmentContent
    addObservationFavorite: observationsApi.AddObservationFavorite
    removeObservationFavorite: observationsApi.RemoveObservationFavorite
    flagObservationImportant: observationsApi.FlagObservationImportant
    unflagObservationImportant: observationsApi.UnflagObservationImportant
    addObservationState: observationsApi.AddObservationState
    readObservationArchive: observationsApi.ReadObservationArchive
  }
  feeds: {
    jsonSchemaService: JsonSchemaService
    permissionService: feedsApi.FeedsPermissionService
    listServiceTypes: feedsApi.ListFeedServiceTypes
    previewTopics: feedsApi.PreviewTopics
    createService: feedsApi.CreateFeedService
    listServices: feedsApi.ListFeedServices
    getService: feedsApi.GetFeedService
    listTopics: feedsApi.ListServiceTopics
    previewFeed: feedsApi.PreviewFeed
    createFeed: feedsApi.CreateFeed
    listAllFeeds: feedsApi.ListAllFeeds
    listServiceFeeds: feedsApi.ListServiceFeeds
    deleteService: feedsApi.DeleteFeedService
    getFeed: feedsApi.GetFeed
    updateFeed: feedsApi.UpdateFeed
    deleteFeed: feedsApi.DeleteFeed
  }
  exports: ExportAppLayer
  locations: {
    readUserLocations: locationsApi.ReadUserLocations
    readLocationsGroupedByUser: locationsApi.ReadLocationsGroupedByUser
    saveUserLocations: locationsApi.SaveUserLocations
  }
  roles: {
    readRoles: rolesApi.ReadRoles
    readRole: rolesApi.ReadRole
    createRole: rolesApi.CreateRole
    updateRole: rolesApi.UpdateRole
    deleteRole: rolesApi.DeleteRole
  }
  icons: StaticIconsAppLayer
  users: UsersAppLayer
  userPreferences: UserPreferencesAppLayer
  systemInfo: SystemInfoAppLayer
  settings: SettingsAppLayer
  searchIndex: SearchIndexAppLayer
  teams: TeamsAppLayer
}

async function initDatabase(): Promise<DatabaseLayer> {
  const { uri, connectRetryDelay, connectTimeout, options } = environment.mongo;

  const conn = await waitForDefaultMongooseConnection(
    mongoose,
    uri,
    connectTimeout,
    connectRetryDelay,
    options
  ).then(() => mongoose.connection);

  const PluginConnectionFactory = function PluginConnectionFactory(
    pluginId: string
  ): GetDbConnection {
    const pluginMongoose = new mongoose.Mongoose();
    // TODO: add event listeners to plugin connections to log how plugins are using the connection
    // TODO: bufferCommands probably exists on mongoose 5+ types. 4 supports the option, but the typedefs don't
    const pluginOptions: mongoose.ConnectOptions & {
      bufferCommands: boolean;
    } = {
      ...options,
      minPoolSize: 5,
      maxPoolSize: 5,
      bufferCommands: false,
      autoIndex: false
    };

    return () => {
      console.info(`get db connection for plugin ${pluginId}`);
      return waitForDefaultMongooseConnection(
        pluginMongoose,
        uri,
        connectTimeout,
        connectRetryDelay,
        pluginOptions
      ).then(() => pluginMongoose.connection);
    };
  };

  // TODO: transition legacy model initialization
  // TODO: inject connection to migrations
  // TODO: explore performing migrations without mongoose models because current models may not be compatible with past migrations

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  require('./models').initializeModels()

  const migrate = await import('./migrate.js')
  await migrate.runDatabaseMigrations(uri, options)

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const eventModel = require('./models/event').Model
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const userModel = require('./models/user').Model
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const settingModel = require('./models/setting').Model
  const TeamDBModule = await import('./models/team.js')

  return {
    conn,
    connectionFactoryForPlugin: PluginConnectionFactory,
    ingress: {
      identityProvider: AuthenticationConfiguration.Model,
      authentication: Authentication.Model
    },
    localIdp: createLocalIdpModels(conn),
    devices: {
      device: DeviceModel(conn)
    },
    feeds: {
      feedServiceTypeIdentity: FeedServiceTypeIdentityModel(conn),
      feedService: FeedServiceModel(conn),
      feed: FeedModel(conn)
    },
    events: {
      event: eventModel
    },
    exports: {
      export: ExportModel(conn)
    },
    icons: {
      staticIcon: StaticIconModel(conn)
    },
    users: {
      user: userModel,
      preference: UserPreferenceModel(conn)
    },
    observations: {
      icons: ObservationIconModel(conn),
      search: ObservationSearchModel(conn)
    },
    locations: {
      location: UserLocationModel(conn),
      recentLocation: RecentUserLocationModel(conn)
    },
    roles: {
      role: RoleModel(conn)
    },
    settings: {
      setting: settingModel
    },
    teams: {
      teamModelLib: TeamDBModule,
      team: TeamDBModule.Model
    },
  };
}

type Repositories = {
  devices: {
    deviceRepo: DevicesRepository;
  }
  events: {
    eventRepo: MageEventRepository
    eventAclRepo: EventAclRepository
  }
  exports: {
    exportRepo: ExportsRepository
    exportStore: ExportStore
  }
  observations: {
    obsRepoFactory: ObservationRepositoryForEvent
    attachmentStore: AttachmentStore
    iconRepo: ObservationIconRepository
    iconStore: ObservationIconContentStore
    searchRepo: ObservationSearchRepository
  };
  feeds: {
    serviceTypeRepo: FeedServiceTypeRepository
    serviceRepo: FeedServiceRepository
    feedRepo: FeedRepository
  }
  icons: {
    staticIconRepo: StaticIconRepository
  }
  ingress: {
    idpRepo: IdentityProviderRepository
    authBindingRepo: AuthenticationBindingRepository
  }
  localIdpRepo: LocalIdpRepository
  users: {
    userRepo: UserRepository
    preferenceRepo: UserPreferenceRepository
    iconStore: UserIconContentStore
  }
  locations: {
    locationRepo: UserLocationRepository
    recentLocationRepo: RecentUserLocationsRepository
  };
  roles: {
    roleRepo: RoleRepository
  };
  enviromentInfo: EnvironmentService;
  settings: {
    settingRepo: SettingRepository
  }
  teams: {
    teamRepo: TeamRepository
  }
}

// TODO: the real thing
const jsonSchemaService: JsonSchemaService = {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async validateSchema(_schema: JSONSchema4): Promise<JsonValidator> {
    return {
      validate: async () => null
    };
  }
}

async function initRepositories(
  models: DatabaseLayer,
  config: BootConfig
): Promise<Repositories> {
  const serviceTypeRepo = new MongooseFeedServiceTypeRepository(
    models.feeds.feedServiceTypeIdentity
  );
  const serviceRepo = new MongooseFeedServiceRepository(
    models.feeds.feedService
  );
  const feedRepo = new MongooseFeedRepository(
    models.feeds.feed,
    new SimpleIdFactory()
  );
  const eventRepo = new MongooseMageEventRepository(models.events.event);
  const eventAclRepo = new MongooseEventAclRepository(models.events.event);
  const deviceRepo = new MongooseDeviceRepository(models.devices.device);
  const exportRepo = new MongooseExportsRepository(
    models.exports.export,
    environment.exportTtl * 1000
  );
  const exportStore = new FileSystemExportContentStore(
    environment.exportDirectory
  );
  const staticIconRepo = new MongooseStaticIconRepository(
    models.icons.staticIcon,
    new SimpleIdFactory(),
    new FileSystemIconContentStore(environment.iconBaseDirectory),
    [new PluginUrlScheme(config.plugins?.servicePlugins || [])]
  );
  const userRepo = new MongooseUserRepository(models.users.user);
  const teamRepo = new MongooseTeamRepository(models.teams.team)
  const userIconStore = new FileSystemUserIconContentStore(
    environment.userBaseDirectory
  );
  const observationIconRepo = new MongooseObservationIconRepository(
    models.observations.icons
  );
  const observationIconStore = new FileSystemObservationIconContentStore(
    environment.iconBaseDirectory
  );
  const locationRepo = new MongooseUserLocationRepository(models.locations.location);
  const recentLocationRepo = new MongooseRecentUserLocationsRepository(models.locations.recentLocation);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  require('./models/user').initialize({
    userLocationRepo: locationRepo,
    recentUserLocationRepo: recentLocationRepo
  });
  const roleRepo = new MongooseRoleRepository(models.roles.role);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  require('./models/role').initialize({ roleRepo });
  const userPreferenceRepo = new MongoosePreferenceRepository(
    models.users.preference
  );
  const settingRepo = new MongooseSettingsRepository(models.settings.setting);
  const attachmentStore = await initializeAttachmentStore(environment.attachmentBaseDirectory)
  const systemInfoService = new EnvironmentServiceImpl(models.conn)

  if (attachmentStore instanceof FileSystemAttachmentStoreInitError) {
    throw attachmentStore
  }

  return {
    devices: {
      deviceRepo
    },
    feeds: {
      serviceTypeRepo,
      serviceRepo,
      feedRepo
    },
    events: {
      eventRepo,
      eventAclRepo
    },
    exports: {
      exportRepo,
      exportStore
    },
    observations: {
      obsRepoFactory: createObservationRepositoryFactory(
        eventRepo,
        DomainEvents
      ),
      iconRepo: observationIconRepo,
      iconStore: observationIconStore,
      attachmentStore,
      searchRepo: new MongooseObservationSearchRepository(models.observations.search)
    },
    icons: {
      staticIconRepo
    },
    ingress: {
      idpRepo: new MongooseIdentityProviderRepository(models.ingress.identityProvider),
      authBindingRepo: new MongooseAuthenticationBindingRepository(models.ingress.authentication)
    },
    localIdpRepo: new MongooseLocalIdpRepository(models.localIdp.securityPolicy, models.localIdp.account),
    users: {
      userRepo,
      preferenceRepo: userPreferenceRepo,
      iconStore: userIconStore
    },
    locations: {
      locationRepo,
      recentLocationRepo
    },
    roles: {
      roleRepo
    },
    teams: {
      teamRepo
    },
    enviromentInfo: systemInfoService,
    settings: {
      settingRepo
    }
  };
}

async function initAppLayer(db: DatabaseLayer, repos: Repositories, attachmentHooks: AttachmentHook[]): Promise<AppLayer> {
  const localIdp = createLocalIdentityProviderService(repos.localIdpRepo)
  const enrollment = await initEnrollmentAppLayer(db, repos, localIdp)
  const events = await initEventsAppLayer(repos)
  const exports = await initExportsAppLayer(repos, log.child({ component: 'export' }))
  const locations = await initLocationsAppLayer(repos)
  const roles = initRolesAppLayer(repos)
  const observations = await initObservationsAppLayer(repos, attachmentHooks)
  const icons = initIconsAppLayer(repos)
  const feeds = initFeedsAppLayer(repos)
  const users = await initUsersAppLayer(repos)
  const userPreferences = initUserPreferencesAppLayer(repos)
  const teams = initTeamsAppLayer(repos, log.child({ component: 'teams' }))
  const systemInfo = initSystemInfoAppLayer(repos, localIdp)
  const settings = initSettingsAppLayer(repos, log.child({ component: 'settings' }))
  const searchIndex = await initSearchIndexAppLayer(repos)

  return {
    enrollment,
    localIdp,
    events,
    exports,
    locations,
    roles,
    observations,
    feeds,
    icons,
    users,
    userPreferences,
    systemInfo,
    settings,
    teams,
    searchIndex,
  }
}

async function initSearchIndexAppLayer(repos: Repositories): Promise<AppLayer['searchIndex']> {
  const eventPermissions = await import('./permissions/permissions.events');
  const permissionService = new SearchIndexPermissionsServiceImpl(
    eventPermissions.defaultEventPermissionsService
  );
  const indexEvent = observationsSearchImpl.IndexEventObservations(
    repos.events.eventRepo,
    repos.observations.obsRepoFactory,
    repos.observations.searchRepo,
    log.child({ component: 'search-index' })
  );

  return {
    searchIndexAll: observationsSearchImpl.SearchIndexAllEvents(
      permissionService,
      repos.events.eventRepo,
      indexEvent
    ),
    searchIndexEvent: observationsSearchImpl.SearchIndexEvent(
      permissionService,
      repos.events.eventRepo,
      indexEvent
    )
  }
}

async function initLocationsAppLayer(repos: Repositories): Promise<AppLayer['locations']> {
  const eventPermissions = await import('./permissions/permissions.events.js')
  const locationPermissionsService = new UserLocationPermissionServiceImpl(
    eventPermissions.defaultEventPermissionsService
  );

  return {
    readUserLocations: locationsImpl.ReadAllUserLocations(
      locationPermissionsService,
      repos.teams.teamRepo,
      repos.locations.locationRepo
    ),
    readLocationsGroupedByUser: locationsImpl.ReadLocationsGroupedByUser(
      locationPermissionsService,
      repos.teams.teamRepo,
      repos.locations.recentLocationRepo
    ),
    saveUserLocations: locationsImpl.SaveUserLocations(
      locationPermissionsService,
      repos.locations.locationRepo,
      repos.locations.recentLocationRepo,
      DomainEvents
    )
  };
}

function initRolesAppLayer(repos: Repositories): AppLayer['roles'] {
  const rolePermissionService = new RolePermissionServiceImpl();
  // TODO: replace with a UserRepository write method once User is migrated
  // to this architecture. for now this delegates to the legacy models/user.js #removeRoleFromUsers.
  const removeRoleFromUsers: rolesImpl.RemoveRoleFromUsers = (roleId) => new Promise((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('./models/user').removeRoleFromUsers({ id: roleId }, (err: any) => err ? reject(err) : resolve());
  });

  return {
    readRoles: rolesImpl.ReadRoles(rolePermissionService, repos.roles.roleRepo),
    readRole: rolesImpl.ReadRole(rolePermissionService, repos.roles.roleRepo),
    createRole: rolesImpl.CreateRole(rolePermissionService, repos.roles.roleRepo),
    updateRole: rolesImpl.UpdateRole(rolePermissionService, repos.roles.roleRepo),
    deleteRole: rolesImpl.DeleteRole(rolePermissionService, repos.roles.roleRepo, removeRoleFromUsers)
  };
}

async function initExportsAppLayer(
  repos: Repositories,
  logger: Logger
): Promise<AppLayer['exports']> {
  const eventPermissions = await import('./permissions/permissions.events.js')
  const exportPermissions = new RoleBasedExportsPermissionService(
    eventPermissions.defaultEventPermissionsService
  );

  const streamObservations = exportsImpl.IterateObservations(
    repos.observations.obsRepoFactory,
    repos.observations.searchRepo
  );

  const exportFactory = (format: ExportFormat): exportsImpl.ExportTransform => {
    switch (format) {
      case 'csv': {
        return new CsvExportTransform(
          repos.locations.locationRepo,
          streamObservations,
          repos.observations.attachmentStore,
          repos.devices.deviceRepo,
          repos.users.userRepo
        );
      }
      case 'kml': {
        return new KmlExportTransform(
          repos.locations.locationRepo,
          streamObservations,
          repos.observations.iconRepo,
          repos.observations.iconStore,
          repos.observations.attachmentStore,
          repos.users.userRepo,
          repos.users.iconStore
        );
      }
      case 'geojson': {
        return new GeoJsonExportTransform(
          repos.locations.locationRepo,
          streamObservations,
          repos.observations.attachmentStore,
          repos.devices.deviceRepo,
          repos.users.userRepo
        );
      }
      case 'geopackage': {
        return new GeoPackageExportTransform(
          repos.locations.locationRepo,
          streamObservations,
          repos.observations.iconStore,
          repos.observations.attachmentStore,
          repos.observations.iconRepo,
          repos.users.userRepo,
          repos.users.iconStore,
          logger
        );
      }
    }
  };

  return {
    createExport: exportsImpl.CreateExport(
      exportFactory,
      repos.exports.exportRepo,
      repos.exports.exportStore,
      exportPermissions,
      repos.teams.teamRepo,
      logger
    ),
    getExports: exportsImpl.FetchExports(
      repos.exports.exportRepo,
      exportPermissions
    ),
    getExportContent: exportsImpl.GetExportContent(
      repos.exports.exportRepo,
      repos.exports.exportStore,
      exportPermissions
    ),
    deleteExport: exportsImpl.DeleteExport(
      repos.exports.exportRepo,
      repos.exports.exportStore,
      exportPermissions
    )
  };
}

async function initUsersAppLayer(repos: Repositories): Promise<AppLayer['users']> {
  const usersPermissions = new RoleBasedUsersPermissionService()
  const searchUsers = createSearchUsersOperation(repos.users.userRepo, usersPermissions)
  return {
    searchUsers
  }
}

async function initEnrollmentAppLayer(db: DatabaseLayer, repos: Repositories, localIdpService: MageLocalIdentityProviderService): Promise<AppLayer['enrollment']> {
  const assignTeamMember: AssignTeamMember = (userId: UserId, teamId: TeamId) =>
    db.teams.teamModelLib.addUser({ _id: teamId }, { id: userId }).then((team) => {
      if (team) {
        return true
      }
      console.warn(`failed to assign user ${userId} to team ${teamId} - team not found`)
      return false
    })
  const assignEventParticipant: AssignEventParticipant = (userId: UserId, eventId: MageEventId) =>
    db.teams.teamModelLib.getTeamForEvent({ _id: eventId })
      .then(team => {
        if (team) {
          return assignTeamMember(userId, team.id)
        }
        console.warn(`failed to assign user ${userId} to event ${eventId} - event team not found`)
        return false
      })
  // deleting the document, as opposed to a query, runs the legacy middleware that also removes the user's references
  const removeUser: RemoveUser = async (userId: UserId) => (await db.users.user.findById(userId))?.deleteOne()
  const userPermissions = new RoleBasedUsersPermissionService()
  const enrollmentService = createEnrollmentService(
    repos.users.userRepo,
    repos.roles.roleRepo,
    repos.ingress.idpRepo,
    repos.ingress.authBindingRepo,
    assignEventParticipant,
    assignTeamMember,
    removeUser,
  )
  const enrollLocalUserByProxy = createEnrollLocalUserByProxyOperation(
    localIdpService,
    enrollmentService,
    userPermissions,
  )
  return { enrollLocalUserByProxy }
}

function initUserPreferencesAppLayer(repos: Repositories): UserPreferencesAppLayer {
  const permissions = new RoleBasedUserPreferencesPermissionService();
  return {
    getEventPreferences: GetEventPreferences(
      repos.users.preferenceRepo,
      permissions
    )
  };
}

function initTeamsAppLayer(repos: Repositories, logger: Logger): AppLayer['teams'] {
  const usersPermissions = new RoleBasedTeamsPermissionService()
  const searchTeams = SearchTeams(repos.teams.teamRepo, usersPermissions)
  return {
    searchTeams,
    listTeamAcl: teamAclImpl.ListTeamAcl(usersPermissions, repos.teams.teamRepo, repos.users.userRepo),
    setTeamAclRole: teamAclImpl.SetTeamAclRole(usersPermissions, repos.teams.teamRepo, repos.users.userRepo, logger),
    removeTeamAclUser: teamAclImpl.RemoveTeamAclUser(usersPermissions, repos.teams.teamRepo, repos.users.userRepo, logger)
  }
}

async function initEventsAppLayer(
  repos: Repositories
): Promise<AppLayer['events']> {
  const eventPermissions = await import('./permissions/permissions.events.js')
  const eventFeedsPermissions = new eventPermissions.EventFeedsPermissionService(
    repos.events.eventRepo,
    eventPermissions.defaultEventPermissionsService
  );

  return {
    addFeedToEvent: eventsImpl.AddFeedToEvent(
      eventPermissions.defaultEventPermissionsService,
      repos.events.eventRepo
    ),
    listEventFeeds: eventsImpl.ListEventFeeds(
      eventPermissions.defaultEventPermissionsService,
      repos.feeds.feedRepo
    ),
    removeFeedFromEvent: eventsImpl.RemoveFeedFromEvent(
      eventPermissions.defaultEventPermissionsService,
      repos.events.eventRepo
    ),
    fetchFeedContent: feedsImpl.FetchFeedContent(
      eventFeedsPermissions,
      repos.feeds.serviceTypeRepo,
      repos.feeds.serviceRepo,
      repos.feeds.feedRepo,
      jsonSchemaService
    ),
    listEventAcl: eventAclImpl.ListEventAcl(
      eventPermissions.defaultEventPermissionsService,
      repos.users.userRepo
    ),
    setEventAclRole: eventAclImpl.SetEventAclRole(
      eventPermissions.defaultEventPermissionsService,
      repos.events.eventAclRepo,
      repos.users.userRepo
    ),
    removeEventAclUser: eventAclImpl.RemoveEventAclUser(
      eventPermissions.defaultEventPermissionsService,
      repos.events.eventAclRepo,
      repos.users.userRepo
    )
  };
}

async function initObservationsAppLayer(
  repos: Repositories,
  attachmentHooks: AttachmentHook[]
): Promise<AppLayer['observations']> {
  const eventPermissions = await import('./permissions/permissions.events')
  const obsPermissions = await import('./permissions/permissions.observations')
  const obsPermissionsService =
    new obsPermissions.ObservationPermissionsServiceImpl(
      eventPermissions.defaultEventPermissionsService
    );

  observationsImpl.registerDeleteRemovedAttachmentsHandler(
    DomainEvents,
    repos.observations.attachmentStore,
    log.child({ component: 'observations' })
  );

  observationsImpl.registerRecordRecentFormFieldChoicesHandler(
    DomainEvents,
    repos.users.preferenceRepo,
    log.child({ component: 'observations' })
  );

  observationsSearchImpl.registerObservationSavedHandler(
    DomainEvents,
    repos.observations.searchRepo
  );

  return {
    readObservation: observationsImpl.ReadObservation(
      obsPermissionsService,
      repos.observations.obsRepoFactory,
      repos.users.userRepo
    ),
    readObservations: observationsImpl.ReadObservations(
      obsPermissionsService,
      repos.observations.obsRepoFactory,
      repos.teams.teamRepo,
      repos.observations.searchRepo
    ),
    allocateObservationId: observationsImpl.AllocateObservationId(
      obsPermissionsService,
      repos.observations.obsRepoFactory
    ),
    saveObservation: observationsImpl.SaveObservation(
      obsPermissionsService,
      repos.observations.obsRepoFactory,
      repos.users.userRepo,
      log.child({ component: 'observations' })
    ),
    storeAttachmentContent: observationsImpl.StoreAttachmentContent(
      obsPermissionsService,
      repos.observations.obsRepoFactory,
      repos.observations.attachmentStore,
      attachmentHooks
    ),
    readAttachmentContent: observationsImpl.ReadAttachmentContent(
      obsPermissionsService,
      repos.observations.obsRepoFactory,
      repos.observations.attachmentStore
    ),
    addObservationFavorite: observationsImpl.AddObservationFavorite(
      obsPermissionsService,
      repos.observations.obsRepoFactory,
      repos.users.userRepo
    ),
    removeObservationFavorite: observationsImpl.RemoveObservationFavorite(
      obsPermissionsService,
      repos.observations.obsRepoFactory,
      repos.users.userRepo
    ),
    flagObservationImportant: observationsImpl.FlagObservationImportant(
      obsPermissionsService,
      repos.observations.obsRepoFactory,
      repos.users.userRepo
    ),
    unflagObservationImportant: observationsImpl.UnflagObservationImportant(
      obsPermissionsService,
      repos.observations.obsRepoFactory,
      repos.users.userRepo
    ),
    addObservationState: observationsImpl.AddObservationState(
      obsPermissionsService,
      repos.observations.obsRepoFactory
    ),
    readObservationArchive: observationsArchiveImpl.ReadObservationArchive(
      obsPermissionsService,
      repos.observations.obsRepoFactory,
      repos.users.userRepo,
      repos.observations.iconRepo,
      repos.observations.iconStore,
      repos.observations.attachmentStore,
      log.child({ component: 'observations' })
    )
  };
}

function initIconsAppLayer(repos: Repositories): StaticIconsAppLayer {
  const permissions = new RoleBasedStaticIconPermissionService();
  return {
    getIcon: GetStaticIcon(permissions, repos.icons.staticIconRepo),
    getIconContent: GetStaticIconContent(permissions, repos.icons.staticIconRepo),
    listIcons: ListStaticIcons(permissions, repos.icons.staticIconRepo),
    createIcon: CreateStaticIcon(permissions, repos.icons.staticIconRepo)
  };
}

function initFeedsAppLayer(repos: Repositories): AppLayer['feeds'] {
  const { serviceTypeRepo, serviceRepo, feedRepo } = repos.feeds;
  const permissionService = new PreFetchedUserRoleFeedsPermissionService();

  const listServiceTypes = feedsImpl.ListFeedServiceTypes(
    permissionService,
    serviceTypeRepo
  );
  const previewTopics = feedsImpl.PreviewTopics(
    permissionService,
    serviceTypeRepo
  );
  const createService = feedsImpl.CreateFeedService(
    permissionService,
    serviceTypeRepo,
    serviceRepo
  );
  const listServices = feedsImpl.ListFeedServices(
    permissionService,
    serviceTypeRepo,
    serviceRepo
  );
  const getService = feedsImpl.GetFeedService(
    permissionService,
    serviceTypeRepo,
    serviceRepo
  );
  const listTopics = feedsImpl.ListServiceTopics(
    permissionService,
    serviceTypeRepo,
    serviceRepo
  );
  const previewFeed = feedsImpl.PreviewFeed(
    permissionService,
    serviceTypeRepo,
    serviceRepo,
    jsonSchemaService,
    repos.icons.staticIconRepo
  );
  const createFeed = feedsImpl.CreateFeed(
    permissionService,
    serviceTypeRepo,
    serviceRepo,
    feedRepo,
    jsonSchemaService,
    repos.icons.staticIconRepo
  );
  const listAllFeeds = feedsImpl.ListAllFeeds(permissionService, feedRepo);
  const listServiceFeeds = feedsImpl.ListServiceFeeds(
    permissionService,
    serviceRepo,
    feedRepo
  );
  const deleteService = feedsImpl.DeleteFeedService(
    permissionService,
    serviceRepo,
    feedRepo,
    repos.events.eventRepo
  );
  const getFeed = feedsImpl.GetFeed(
    permissionService,
    serviceTypeRepo,
    serviceRepo,
    feedRepo
  );
  const updateFeed = feedsImpl.UpdateFeed(
    permissionService,
    serviceTypeRepo,
    serviceRepo,
    feedRepo,
    repos.icons.staticIconRepo
  );
  const deleteFeed = feedsImpl.DeleteFeed(
    permissionService,
    feedRepo,
    repos.events.eventRepo
  );

  return {
    jsonSchemaService,
    permissionService,
    listServiceTypes,
    previewTopics,
    createService,
    listServices,
    getService,
    listTopics,
    previewFeed,
    createFeed,
    listAllFeeds,
    listServiceFeeds,
    deleteService,
    getFeed,
    updateFeed,
    deleteFeed
  };
}

function initSystemInfoAppLayer(repos: Repositories, localIdpService: MageLocalIdentityProviderService): SystemInfoAppLayer {
  const permissionsService = new RoleBasedSystemInfoPermissionService();
  const packageJson = require('../package.json');
  const [major, minor, patch] = packageJson.apiVersion.split('.').map(Number);
  const version: ApiVersion = { major, minor, patch };
  const serverVersion: string = packageJson.version;
  return {
    readSystemInfo: CreateReadSystemInfo(
      repos.enviromentInfo,
      version,
      serverVersion,
      Settings,
      AuthenticationConfiguration,
      AuthenticationConfigurationTransformer,
      permissionsService,
      localIdpService
    ),
    permissionsService
  };
}

function initSettingsAppLayer(
  repos: Repositories,
  logger: Logger
): AppLayer['settings'] {
  const mapPermissions = new RoleBasedMapPermissionService();
  const getMapSettings = FetchMapSettings(repos.settings.settingRepo, mapPermissions, logger);
  const updateMapSettings = UpdateMapSettings(repos.settings.settingRepo, mapPermissions, logger);
  return {
    getMapSettings,
    updateMapSettings
  };
}

async function initWebLayer(
  repos: Repositories,
  app: AppLayer,
  webUIPlugins: string[]
): Promise<{
  webController: express.Application;
  addPluginRoutes: (pluginId: string, initPluginRoutes: WebRoutesHooks) => void;
}> {
  // inject services the legacy web layer requires before loading it
  const { default: AuthenticationInitializer } = await import('./authentication/index.js')
  AuthenticationInitializer.localIdpService = app.localIdp
  // load routes the old way
  const webLayer = await import('./express.js')
  const webController = webLayer.app;
  const webAuth = webLayer.auth;

  const appRequestFactory: WebAppRequestFactory<AppRequest<UserWithRole>> = <Params>(
    req: express.Request,
    params: Params
  ): AppRequest<UserWithRole> & Params => {
    return {
      ...params,
      context: baseAppRequestContext(req)
    };
  };

  const eventScopedRequestFactory: WebAppRequestFactory<eventsApi.EventRequest<UserWithRole>> = <Params>(
    req: express.Request,
    params: Params
  ): eventsApi.EventRequest<UserWithRole> & Params => {
    return {
      ...params,
      context: {
        ...baseAppRequestContext(req),
        mageEvent: req[eventScopeKey]!.mageEvent
      }
    };
  };

  const bearerAuthentication = webAuth.bearerAuthentication;

  // Attempts bearer authentication but never rejects the request - if a valid
  // token is present req.user is populated, otherwise req.user is set to an
  // AnonymousUser so routes can return a reduced/redacted response.
  const optionalBearerAuthentication: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => void = (req, res, next) => {
    webAuth.passport.authenticate('bearer', { session: false }, (err: any, user: UserWithRole) => {
      if (err) return next(err)
      req.user = user as UserWithRole || {} as AnonymousUser
      next()
    })(req, res, next)
  }

  const settingsRoutes = SettingsRoutes(app.settings, appRequestFactory);
  webController.use('/api/settings', [bearerAuthentication, settingsRoutes]);

  const nextTeamsRoutes = NextTeamsRoutes(app.teams, appRequestFactory)
  /*
  TODO: cannot mount at /api/teams/search because the /api/teams/:teamId route
  comes first and catches the request.  when old routes move to new sub-router,
  ensure this and the web client changes appropriately
  */
  webController.use('/api/next-teams', [
    bearerAuthentication,
    nextTeamsRoutes
  ])

  const teamRoutes = TeamRoutes(app.teams, appRequestFactory)
  webController.use('/api/teams', [
    bearerAuthentication,
    teamRoutes
  ])

  const enrollmentRoutes = EnrollmentRoutes(app.enrollment, appRequestFactory);
  webController.use('/api/users', [bearerAuthentication, enrollmentRoutes])

  const usersRoutes = UsersRoutes(app.users, appRequestFactory);
  /*
  TODO: cannot mount at /api/users/search because the /api/users/:userId route
  comes first and catches the request.  when old routes move to new sub-router,
  ensure this and the web client changes appropriately
  */
  webController.use('/api/next-users', [bearerAuthentication, usersRoutes]);

  const feedsRoutes = FeedsRoutes(app.feeds, appRequestFactory);
  webController.use('/api/feeds', [bearerAuthentication, feedsRoutes]);

  const iconsRoutes = StaticIconRoutes(app.icons, appRequestFactory);
  webController.use('/api/icons', [bearerAuthentication, iconsRoutes]);

  const searchIndexRoutes = SearchIndexRoutes(app.searchIndex, appRequestFactory);
  webController.use('/api/search-index', [bearerAuthentication, searchIndexRoutes]);

  const systemInfoRoutes = SystemInfoRoutes(app.systemInfo, appRequestFactory);
  webController.use('/api', [optionalBearerAuthentication, systemInfoRoutes]);

  const observationRequestFactory: WebAppRequestFactory<observationsApi.ObservationRequest> = <Params extends object = Record<string, never>>(
    req: express.Request,
    params?: Params
  ) => {
    const { context } = eventScopedRequestFactory(req);
    return {
      ...params,
      context: {
        ...context,
        userId: (req.user as any).id,
        deviceId: (req as any).provisionedDeviceId
      }
    } as observationsApi.ObservationRequest & Params;
  };

  const observationsRoutes = ObservationRoutes(
    app.observations,
    observationRequestFactory
  );

  webController.use(`/api/events/:${eventScopeKey}/observations`, [
    bearerAuthentication,
    ensureEventScope(repos.events.eventRepo),
    observationsRoutes
  ]);

  const eventFeedsRoutes = EventFeedsRoutes(app.events, eventScopedRequestFactory);
  webController.use(`/api/events/:${eventScopeKey}/feeds`, [
    bearerAuthentication,
    ensureEventScope(repos.events.eventRepo),
    eventFeedsRoutes
  ]);

  const eventAclRoutes = EventAclRoutes(app.events, eventScopedRequestFactory);
  webController.use(`/api/events/:${eventScopeKey}/acl`, [
    bearerAuthentication,
    ensureEventScope(repos.events.eventRepo),
    eventAclRoutes
  ]);

  const exportRoutes = ExportRoutes(app.exports, eventScopedRequestFactory);
  webController.use(`/api/events/:${eventScopeKey}/exports`, [
    bearerAuthentication,
    ensureEventScope(repos.events.eventRepo),
    exportRoutes
  ]);

  const myExportRoutes = MyExportRoutes(app.exports, appRequestFactory);
  webController.use(`/api/exports/mine`, [bearerAuthentication, myExportRoutes]);

  const userLocationRoutes = UserLocationRoutes(app.locations, eventScopedRequestFactory);
  webController.use(`/api/events/:${eventScopeKey}/locations`, [
    bearerAuthentication,
    ensureEventScope(repos.events.eventRepo),
    userLocationRoutes
  ]);

  const preferencesRoutes = UserPreferencesRoutes(app.userPreferences, appRequestFactory);
  webController.use(`/api/my/preferences`, [bearerAuthentication, preferencesRoutes]);

  const roleRoutes = RoleRoutes(app.roles, appRequestFactory);
  webController.use('/api/roles', [bearerAuthentication, roleRoutes]);

  const webUiPluginRoutes = WebUIPluginRoutes(webUIPlugins);

  webController.use('/ui_plugins', [
    bearerAuthentication,
    webUiPluginRoutes
  ]);

  const pluginAppRequestContext: GetAppRequestContext = (
    req: express.Request
  ): AppRequestContext<UserExpanded> => {
    return {
      requestToken: Symbol(),
      requestingPrincipal(): UserExpanded {
        return {
          ...req.user.toJSON(),
          id: req.user._id.toHexString()
        } as UserExpanded
      },
      locale(): Locale | null {
        return Object.freeze({
          languagePreferences: parseAcceptLanguageHeader(req.headers['accept-language'])
        })
      }
    }
  }
  try {
    const webAppPackagePath = require.resolve('@ngageoint/mage.web-app/package.json');
    const webAppPath = path.dirname(webAppPackagePath);
    webController.use(express.static(webAppPath));
  } catch (err) {
    console.warn('failed to load mage web app package', err);
  }

  return {
    webController,
    addPluginRoutes: (pluginId: string, initPluginRoutes: WebRoutesHooks): void => {
      if (initPluginRoutes.webRoutes.public) {
        const routes = initPluginRoutes.webRoutes.public(pluginAppRequestContext)
        webController.use(`/plugins/${pluginId}`, [routes])
      }
      if (initPluginRoutes.webRoutes.protected) {
        const routes = initPluginRoutes.webRoutes.protected(pluginAppRequestContext)
        webController.use(`/plugins/${pluginId}`, [bearerAuthentication, routes])
      }
    }
  }
}

function initTasks(repos: Repositories, logger: Logger): Task[] {
  const exportTask = new ExportArchiveTask(
    environment.exportDirectory,
    environment.exportSweepInterval,
    repos.exports.exportStore,
    repos.exports.exportRepo,
    logger
  );

  const indexEventObservations = observationsSearchImpl.IndexEventObservations(
    repos.events.eventRepo,
    repos.observations.obsRepoFactory,
    repos.observations.searchRepo,
    log.child({ component: 'search-index' })
  );
  const searchIndexTask: Task = {
    background: true,
    run(): Promise<void> {
      return observationsSearchImpl.indexAllEvents(repos.events.eventRepo, indexEventObservations);
    }
  };

  return [exportTask, searchIndexTask];
}

function baseAppRequestContext(req: express.Request): AppRequestContext<UserWithRole> {
  return {
    requestToken: Symbol(),
    requestingPrincipal(): UserWithRole {
      return req.user as UserWithRole || {} as AnonymousUser
    },
    locale(): Locale | null {
      return Object.freeze({
        languagePreferences: parseAcceptLanguageHeader(req.headers['accept-language'])
      })
    }
  }
}
