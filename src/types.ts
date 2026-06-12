export interface FixeiSettings {
  apiBaseUrl: string;
  apiToken: string;
  vaultFolder: string;
  syncIntervalSec: number;
  conflictStrategy: 'save-both' | 'server-wins' | 'local-wins';
  lastServerTime: string | null;
}

export interface FixeiAttachment {
  uuid: string;
  name: string;
  mime: string | null;
  size: number | null;
}

export interface FixeiItem {
  id: string;
  directory_id: string;
  section_id: string | null;
  title: string;
  type: string;
  is_pinned?: boolean;
  position?: number;
  tag_ids?: string[];
  created_at: string;
  updated_at: string;
  _deleted?: boolean;
  _deleted_at?: string;
  content?: string;
  metadata?: Record<string, unknown>;
  attachments?: FixeiAttachment[];
  attachments_count?: number;
}

export interface FixeiDirectory {
  id: string;
  name: string;
  parent_id: string | null;
  position: number;
  is_desk?: boolean;
  is_shared?: boolean;
  created_at: string;
  updated_at: string;
  _deleted?: boolean;
  _deleted_at?: string;
}

export interface SyncChangesResponse {
  server_time: string;
  directories: FixeiDirectory[];
  items: FixeiItem[];
  total_items_changed: number;
  next_cursor: string | null;
  has_more: boolean;
}

export interface VaultState {
  itemPaths: Record<string, string>;
  itemHashes: Record<string, string>;
  itemSeen: Record<string, string>;
  // itemUuid → directory_id. Usado pra calcular irmãos do mesmo diretório
  // e popular fixei_related no frontmatter (vira aresta no graph view).
  itemDirIds: Record<string, string>;
  // Cache local da hierarquia — `/sync/changes` só devolve diretórios mudados,
  // então mantemos um snapshot completo aqui pra resolver paths.
  directoriesCache: Record<string, FixeiDirectory>;
  // attachments[itemUuid][attUuid] = { name, size } — usado pra detectar
  // attachment removido ou renomeado entre syncs e evitar re-download
  // quando size não mudou.
  attachments: Record<string, Record<string, { name: string; size: number | null }>>;
}

export const DEFAULT_SETTINGS: FixeiSettings = {
  apiBaseUrl: 'https://fixei.app',
  apiToken: '',
  vaultFolder: 'Fixei',
  syncIntervalSec: 60,
  conflictStrategy: 'save-both',
  lastServerTime: null,
};

export const DEFAULT_STATE: VaultState = {
  itemPaths: {},
  itemHashes: {},
  itemSeen: {},
  itemDirIds: {},
  directoriesCache: {},
  attachments: {},
};
