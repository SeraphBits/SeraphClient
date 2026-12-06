import { invoke } from "@tauri-apps/api/core";

export type OnLaunch = "keep" | "minimize" | "close";
export interface Settings {
  version: number;
  ramMb: number;
  javaPath: string | null;
  jvmArgs: string;
  instancesDir: string | null;
  onLaunch: OnLaunch;
  hardwareAcceleration: boolean;
  theme: "dark" | "light";
  uiScale: number;
  animations: boolean;
  sounds: boolean;
  discordPresence: boolean;
  termsAccepted: string;
}
export interface StorageInfo { cacheBytes: number; dataBytes: number }
export interface SystemInfo { maxRamMb: number }
export interface SupportedVersion { id: string; javaMajor: number; loader: string }
export interface InstanceSettings {
  ramMb: number | null;
  jvmArgs: string | null;
  javaPath: string | null;
  width: number | null;
  height: number | null;
  fullscreen: boolean | null;
  logRetentionDays: number | null; // 1-7, null = default (3)
}
export interface ModUpdate { projectId: string; title: string; currentVersion: string; latestVersion: string }
export interface Instance {
  id: string; name: string; version: string; createdAt: number; lastUsed: number;
  icon: string | null;          // built-in icon id
  customIcon: boolean;
  iconData: string | null;      // uploaded icon as a data URL
  settings: InstanceSettings;
}
export interface InstanceList { instances: Instance[] }
/** What can be installed from Modrinth. Modpacks create a new instance instead of installing into this one. */
export type ContentKind = "mod" | "resourcepack" | "shader" | "modpack";
export interface ModHit { projectId: string; slug: string; title: string; description: string; iconUrl: string | null; downloads: number; author: string }
export interface SearchResult { hits: ModHit[]; total: number }
export interface InstalledMod { projectId: string; title: string; versionId: string; versionNumber: string; filename: string; dependency: boolean; iconUrl: string | null; kind: "mod" | "resourcepack" | "shader" }
export interface InstancePlaytime { instanceId: string; name: string; seconds: number; launches: number; lastPlayed: number }
export interface PlayStats { totalSeconds: number; launches: number; lastPlayed: number; instances: InstancePlaytime[] }
export interface NewsItem { id: string; tag: string; title: string; body: string; date: string }
export interface Server { id: string; name: string; address: string }
export interface ServerStatus { id: string; online: boolean; playersOnline: number; playersMax: number; version: string; motd: string; latencyMs: number; favicon: string | null }
export interface Achievement { id: string; progress: number; target: number; unlockedAt: number }
export interface AchievementState { list: Achievement[]; newly: string[] }
export interface AddResult { added: string[]; created: string[]; errors: string[] }
export interface FriendPerson { uuid: string; name: string }
export interface Friend extends FriendPerson { online: boolean; activity: string; unread: number; key: string | null }
export interface ChatMessage { id: number; mine: boolean; created: number; senderKey: string; recipientKey: string; iv: string; box: string; tag: string }
export interface ReportedMessage { id: number; text: string; k: string }
export type ReportReason = "harassment" | "spam" | "inappropriate" | "name" | "other";
export interface FriendsState { friends: Friend[]; incoming: FriendPerson[]; outgoing: FriendPerson[]; blocked: FriendPerson[] }
export interface FriendPrivacy { showActivity: boolean; appearOffline: boolean }
export interface FriendAccount extends FriendPrivacy { id: string; username: string; key: string | null; hasEmail: boolean; emailAvailable: boolean }
export interface Screenshot { instanceId: string; instanceName: string; filename: string; path: string; modified: number }
export interface GameLog { exists: boolean; text: string; modified: number }
export interface GameProgress { instanceId: string; stage: string; percent: number; message: string }
export interface GameStateEvent { instanceId: string; state: "running" | "exited"; exitCode: number | null; crashed: boolean; seconds: number; detail: string }
export interface Account { id: string; username: string; skinUrl: string | null }
export interface AccountList { accounts: Account[]; activeId: string | null }
export interface AppInfo { name: string; version: string; dataDir: string }

/** Backend errors arrive as plain strings; normalize anything else. */
export function errorMessage(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : "Something went wrong.";
}

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  listVersions: () => invoke<SupportedVersion[]>("list_supported_versions"),
  listInstances: () => invoke<InstanceList>("list_instances"),
  createInstance: (name: string, version: string) => invoke<Instance>("create_instance", { name, version }),
  setInstanceIcon: (id: string, preset: string | null, customPngBase64: string | null) =>
    invoke<Instance>("set_instance_icon", { id, preset, customPngBase64 }),
  touchInstance: (id: string) => invoke<void>("touch_instance", { id }),
  topMods: (version: string, limit: number) => invoke<ModHit[]>("top_mods", { version, limit }),
  refreshActiveAccount: () => invoke<AccountList>("refresh_active_account"),
  deleteInstance: (id: string) => invoke<void>("delete_instance", { id }),
  searchMods: (instanceId: string, query: string, offset: number, kind: ContentKind) =>
    invoke<SearchResult>("search_mods", { instanceId, query, offset, kind }),
  listInstalledMods: (instanceId: string) => invoke<InstalledMod[]>("list_installed_mods", { instanceId }),
  installMod: (instanceId: string, projectId: string, title: string, iconUrl: string | null, kind: "mod" | "resourcepack" | "shader" = "mod") =>
    invoke<InstalledMod[]>("install_mod", { instanceId, projectId, title, iconUrl, kind }),
  installModpack: (projectId: string) => invoke<Instance>("install_modpack", { projectId }),
  removeMod: (instanceId: string, projectId: string) => invoke<InstalledMod[]>("remove_mod", { instanceId, projectId }),
  warmUp: () => invoke<void>("warm_up"),
  listAccounts: () => invoke<AccountList>("list_accounts"),
  beginLogin: () => invoke<AccountList>("begin_login"),
  cancelLogin: () => invoke<void>("cancel_login"),
  setActiveAccount: (id: string) => invoke<AccountList>("set_active_account", { id }),
  removeAccount: (id: string) => invoke<AccountList>("remove_account", { id }),
  getSystemInfo: () => invoke<SystemInfo>("get_system_info"),
  getAutostart: () => invoke<boolean>("get_autostart"),
  setAutostart: (enabled: boolean) => invoke<boolean>("set_autostart", { enabled }),
  openDataFolder: () => invoke<void>("open_data_folder"),
  openInstancesFolder: () => invoke<void>("open_instances_folder"),
  getStorageInfo: () => invoke<StorageInfo>("get_storage_info"),
  clearCache: () => invoke<StorageInfo>("clear_cache"),
  updateInstanceSettings: (id: string, settings: InstanceSettings) => invoke<Instance>("update_instance_settings", { id, settings }),
  duplicateInstance: (id: string) => invoke<Instance>("duplicate_instance", { id }),
  exportInstance: (id: string, path: string) => invoke<void>("export_instance", { id, path }),
  importMrpack: (path: string) => invoke<Instance>("import_mrpack", { path }),
  checkModUpdates: (instanceId: string) => invoke<ModUpdate[]>("check_mod_updates", { instanceId }),
  updateMod: (instanceId: string, projectId: string) => invoke<InstalledMod[]>("update_mod", { instanceId, projectId }),
  launchInstance: (instanceId: string) => invoke<void>("launch_instance", { instanceId }),
  runningInstances: () => invoke<string[]>("running_instances"),
  stopInstance: (instanceId: string) => invoke<void>("stop_instance", { instanceId }),
  readGameLog: (instanceId: string) => invoke<GameLog>("read_game_log", { instanceId }),
  openGameLogsFolder: (instanceId: string) => invoke<void>("open_game_logs_folder", { instanceId }),
  clearGameLogs: (instanceId: string) => invoke<number>("clear_game_logs", { instanceId }),
  friendsConfigured: () => invoke<boolean>("friends_configured"),
  friendsAccount: () => invoke<FriendAccount | null>("friends_account"),
  friendsRegister: (username: string, password: string) => invoke<{ username: string }>("friends_register", { username, password }),
  friendsLogin: (username: string, password: string) => invoke<{ username: string }>("friends_login", { username, password }),
  friendsLogout: () => invoke<void>("friends_logout"),
  friendsChangePassword: (oldPassword: string, newPassword: string) => invoke<void>("friends_change_password", { oldPassword, newPassword }),
  friendsDeleteAccount: (password: string) => invoke<void>("friends_delete_account", { password }),
  friendsState: () => invoke<FriendsState>("friends_state"),
  friendsRequest: (name: string) => invoke<{ ok: boolean; accepted: boolean }>("friends_request", { name }),
  friendsRespond: (action: "accept" | "remove", uuid: string) => invoke<void>("friends_respond", { action, uuid }),
  friendsBlock: (uuid: string, blocked: boolean) => invoke<void>("friends_block", { uuid, blocked }),
  friendsReport: (uuid: string, reason: ReportReason, details: string, evidence: ReportedMessage[]) => invoke<void>("friends_report", { uuid, reason, details, evidence }),
  friendsMessages: (uuid: string, after: number) => invoke<{ messages: ChatMessage[] }>("friends_messages", { uuid, after }),
  friendsSend: (uuid: string, message: object) => invoke<void>("friends_send", { uuid, message }),
  friendsPublishKey: (key: string) => invoke<void>("friends_publish_key", { key }),
  friendsEmailSet: (email: string, password: string) => invoke<void>("friends_email_set", { email, password }),
  friendsEmailVerify: (code: string) => invoke<void>("friends_email_verify", { code }),
  friendsEmailRemove: (password: string) => invoke<void>("friends_email_remove", { password }),
  friendsRecoverStart: (username: string, email: string) => invoke<void>("friends_recover_start", { username, email }),
  friendsRecoverFinish: (username: string, code: string, newPassword: string) => invoke<void>("friends_recover_finish", { username, code, newPassword }),
  friendsSetPrivacy: (showActivity: boolean, appearOffline: boolean) => invoke<void>("friends_set_privacy", { showActivity, appearOffline }),
  friendsHeartbeat: (activity: string) => invoke<void>("friends_heartbeat", { activity }),
  updatesConfigured: () => invoke<boolean>("updates_configured"),
  setPresence: (details: string, state: string) => invoke<void>("set_presence", { details, state }),
  getPlayStats: () => invoke<PlayStats>("get_play_stats"),
  fetchNews: () => invoke<NewsItem[]>("fetch_news"),
  listServers: () => invoke<Server[]>("list_servers"),
  addServer: (name: string, address: string) => invoke<Server[]>("add_server", { name, address }),
  removeServer: (id: string) => invoke<Server[]>("remove_server", { id }),
  pingServers: () => invoke<ServerStatus[]>("ping_servers"),
  checkAchievements: () => invoke<AchievementState>("check_achievements"),
  addLocalFiles: (instanceId: string, paths: string[]) => invoke<AddResult>("add_local_files", { instanceId, paths }),
  listScreenshots: () => invoke<Screenshot[]>("list_screenshots"),
  deleteScreenshot: (instanceId: string, filename: string) => invoke<void>("delete_screenshot", { instanceId, filename }),
  openScreenshotsFolder: (instanceId: string) => invoke<void>("open_screenshots_folder", { instanceId }),
  getAppInfo: () => invoke<AppInfo>("get_app_info"),
};
