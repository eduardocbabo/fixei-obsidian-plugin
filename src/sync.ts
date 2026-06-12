import { App, TFile, TFolder, normalizePath, stringifyYaml } from 'obsidian';
import { fetchAttachmentBytes, fetchSyncChanges } from './api';
import { FixeiAttachment, FixeiDirectory, FixeiItem, FixeiSettings, VaultState } from './types';

const FORBIDDEN_FILENAME = /[\\/:*?"<>|]/g;
const ATTACHMENTS_DIR = '.attachments';
const IMAGE_MIME_PREFIX = 'image/';

function sanitize(name: string): string {
  const cleaned = (name || '').replace(FORBIDDEN_FILENAME, '_').trim().slice(0, 100);
  return cleaned || 'sem-titulo';
}

function buildFrontmatter(item: FixeiItem, apiBase: string, related: string[]): string {
  const fm: Record<string, unknown> = {
    fixei_uuid: item.id,
    fixei_directory_id: item.directory_id,
    fixei_type: item.type,
    fixei_tags: item.tag_ids ?? [],
    fixei_url: `${apiBase.replace(/\/+$/, '')}/items/${item.id}`,
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
  if (item.attachments_count) fm.attachments_count = item.attachments_count;
  if (related.length > 0) fm.fixei_related = related;
  return `---\n${stringifyYaml(fm)}---\n\n`;
}

function siblingIds(state: VaultState, dirId: string, excludeId?: string): string[] {
  const out: string[] = [];
  for (const [id, did] of Object.entries(state.itemDirIds)) {
    if (did === dirId && id !== excludeId) out.push(id);
  }
  return out;
}

function basenameFromPath(path: string): string {
  const file = path.split('/').pop() ?? path;
  return file.replace(/\.md$/, '');
}

function siblingWikilinks(state: VaultState, dirId: string, excludeId?: string): string[] {
  return siblingIds(state, dirId, excludeId)
    .map((id) => state.itemPaths[id])
    .filter((p): p is string => Boolean(p))
    .map((p) => `[[${basenameFromPath(p)}]]`);
}

function buildBody(item: FixeiItem): string {
  const content = item.content ?? '';
  switch (item.type) {
    case 'markdown':
    case 'md':
    case 'txt':
    case 'checklist':
      return content;
    case 'sql':
    case 'code_snippet':
    case 'snippet':
    case 'prompt': {
      const meta = (item.metadata ?? {}) as { language?: string; dialect?: string };
      const lang = meta.language || meta.dialect || (item.type === 'sql' ? 'sql' : '');
      return '```' + lang + '\n' + content + '\n```\n';
    }
    case 'link': {
      const meta = (item.metadata ?? {}) as { url?: string; og_description?: string };
      const url = meta.url || content;
      const desc = meta.og_description ? `\n\n${meta.og_description}` : '';
      return `[${item.title}](${url})${desc}\n`;
    }
    default:
      // Tipos complexos: readonly placeholder. Edição volta pelo Fixei.
      return `> ⚠️ Item do tipo \`${item.type}\` — somente leitura no Obsidian. Edite em fixei.app.\n\n` +
        '```json\n' + content + '\n```\n';
  }
}

function attachmentVaultPath(root: string, itemUuid: string, name: string): string {
  return normalizePath([root, ATTACHMENTS_DIR, itemUuid, sanitize(name)].join('/'));
}

function buildAttachmentsSection(
  item: FixeiItem,
  attachments: FixeiAttachment[],
  root: string,
): string {
  if (attachments.length === 0) return '';
  const lines = attachments.map((a) => {
    const path = attachmentVaultPath(root, item.id, a.name);
    const isImage = (a.mime || '').startsWith(IMAGE_MIME_PREFIX);
    // Wikilink resolve a partir da raiz do vault (Obsidian aceita path absoluto)
    return isImage ? `![[${path}]]` : `[[${path}|${a.name}]]`;
  });
  return `\n\n## Anexos\n\n${lines.join('\n\n')}\n`;
}

function buildPath(
  item: FixeiItem,
  cache: Record<string, FixeiDirectory>,
  root: string,
): string {
  const segs: string[] = [];
  const seen = new Set<string>();
  let cur: FixeiDirectory | undefined = cache[item.directory_id];
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (!cur._deleted) segs.unshift(sanitize(cur.name));
    if (!cur.parent_id) break;
    cur = cache[cur.parent_id];
  }
  const filename = sanitize(item.title) + '.md';
  return normalizePath([root, ...segs, filename].filter(Boolean).join('/'));
}

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface SyncResult {
  pulled: number;
  deleted: number;
  serverTime: string | null;
}

export class SyncEngine {
  constructor(
    private app: App,
    private settings: FixeiSettings,
    private state: VaultState,
    private persist: () => Promise<void>,
  ) {}

  // Backfill: pra cada arquivo já no vault, lê fixei_directory_id do
  // frontmatter pra popular state.itemDirIds e reescreve fixei_related.
  // Usado depois de upgrade do plugin (estado antigo não tem itemDirIds).
  async rebuildRelated(): Promise<{ scanned: number; refreshed: number }> {
    let scanned = 0;
    for (const [itemId, path] of Object.entries(this.state.itemPaths)) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) continue;
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      const dirId = fm?.fixei_directory_id as string | undefined;
      if (dirId) {
        this.state.itemDirIds[itemId] = dirId;
        scanned += 1;
      }
    }
    let refreshed = 0;
    for (const itemId of Object.keys(this.state.itemDirIds)) {
      await this.refreshRelatedFrontmatter(itemId);
      refreshed += 1;
    }
    await this.persist();
    return { scanned, refreshed };
  }

  async pullOnce(): Promise<SyncResult> {
    let pulled = 0;
    let deleted = 0;
    let cursor: string | null = null;
    let serverTime: string | null = this.settings.lastServerTime;
    const items: FixeiItem[] = [];
    let pages = 0;
    let dirsReceived = 0;

    do {
      const resp = await fetchSyncChanges(this.settings, {
        since: this.settings.lastServerTime,
        cursor,
      });
      pages += 1;
      dirsReceived += resp.directories.length;
      const withAtt = resp.items.find((it) => (it.attachments?.length ?? 0) > 0);
      console.log('[fixei-sync] page', pages, {
        dirs: resp.directories.length,
        items: resp.items.length,
        total: resp.total_items_changed,
        has_more: resp.has_more,
        server_time: resp.server_time,
        sample_item: resp.items[0]
          ? {
              id: resp.items[0].id,
              title: resp.items[0].title,
              type: resp.items[0].type,
              deleted: resp.items[0]._deleted,
              attachments_count: resp.items[0].attachments_count,
              attachments_field_present: Array.isArray(resp.items[0].attachments),
              attachments: resp.items[0].attachments,
            }
          : null,
        sample_item_with_attachments: withAtt
          ? { id: withAtt.id, title: withAtt.title, type: withAtt.type, attachments: withAtt.attachments }
          : 'none in this page',
      });
      for (const d of resp.directories) {
        if (d._deleted) {
          delete this.state.directoriesCache[d.id];
        } else {
          this.state.directoriesCache[d.id] = d;
        }
      }
      items.push(...resp.items);
      serverTime = resp.server_time;
      cursor = resp.has_more ? resp.next_cursor : null;
    } while (cursor);

    console.log('[fixei-sync] iteration start', {
      itemsTotal: items.length,
      dirsCacheSize: Object.keys(this.state.directoriesCache).length,
      vaultFolder: this.settings.vaultFolder,
    });

    // Reconcilia paths de items já sincronizados: se a hierarquia de
    // diretórios mudou (rename, move, ou mudança na lógica de buildPath
    // como inclusão do desk), arquivos existentes precisam ser movidos
    // mesmo sem o item vir no payload incremental.
    await this.reconcilePaths();

    for (const item of items) {
      try {
        if (item._deleted) {
          deleted += (await this.deleteLocal(item)) ? 1 : 0;
          continue;
        }
        const ok = await this.applyRemote(item);
        if (ok) pulled += 1;
      } catch (e) {
        console.error('[fixei-sync] item failed', { id: item.id, title: item.title, type: item.type, err: (e as Error).message });
      }
    }

    this.settings.lastServerTime = serverTime;
    await this.persist();
    console.log('[fixei-sync] iteration done', { pulled, deleted, pages, dirsReceived });
    return { pulled, deleted, serverTime };
  }

  private async deleteLocal(item: FixeiItem): Promise<boolean> {
    const oldDirId = this.state.itemDirIds[item.id];
    const path = this.state.itemPaths[item.id];
    delete this.state.itemPaths[item.id];
    delete this.state.itemHashes[item.id];
    delete this.state.itemSeen[item.id];
    delete this.state.itemDirIds[item.id];
    delete this.state.attachments[item.id];

    // Apaga pasta de anexos do item, se existir
    const attDir = normalizePath(
      [this.settings.vaultFolder, ATTACHMENTS_DIR, item.id].join('/'),
    );
    const folder = this.app.vault.getAbstractFileByPath(attDir);
    if (folder instanceof TFolder) {
      await this.app.vault.delete(folder, true);
    }

    let removed = false;
    if (path) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) {
        await this.app.vault.delete(file);
        removed = true;
      }
    }

    if (oldDirId) {
      for (const sid of siblingIds(this.state, oldDirId)) {
        await this.refreshRelatedFrontmatter(sid);
      }
    }

    return removed;
  }

  private async applyRemote(item: FixeiItem): Promise<boolean> {
    const oldDirId = this.state.itemDirIds[item.id];
    const newDirId = item.directory_id;

    const targetPath = buildPath(item, this.state.directoriesCache, this.settings.vaultFolder);
    const attachments = item.attachments ?? [];

    await this.ensureFolder(parentFolder(targetPath));

    const oldPath = this.state.itemPaths[item.id];
    const oldFile = oldPath ? this.app.vault.getAbstractFileByPath(oldPath) : null;

    let finalPath = targetPath;
    if (oldFile instanceof TFile) {
      if (oldPath !== targetPath) {
        await this.ensureFolder(parentFolder(targetPath));
        await this.app.fileManager.renameFile(oldFile, targetPath);
      }
    } else {
      const existing = this.app.vault.getAbstractFileByPath(targetPath);
      if (existing instanceof TFile) {
        finalPath = withUuidSuffix(targetPath, item.id);
      }
    }

    // Atualiza tracking ANTES de calcular siblings (pra cobrir o caso de
    // primeiro item entrando no diretório — o próprio entra no itemPaths).
    this.state.itemPaths[item.id] = finalPath;
    this.state.itemDirIds[item.id] = newDirId;

    const related = siblingWikilinks(this.state, newDirId, item.id);
    const content =
      buildFrontmatter(item, this.settings.apiBaseUrl, related) +
      buildBody(item) +
      buildAttachmentsSection(item, attachments, this.settings.vaultFolder);

    const target = this.app.vault.getAbstractFileByPath(finalPath);
    if (target instanceof TFile) {
      await this.app.vault.modify(target, content);
    } else {
      await this.app.vault.create(finalPath, content);
    }

    this.state.itemSeen[item.id] = item.updated_at;
    this.state.itemHashes[item.id] = await sha256(content);

    await this.syncAttachments(item.id, attachments);

    // Atualiza fixei_related dos irmãos: do dir antigo (se mudou) pra
    // remover este item, e do dir novo pra incluir este item.
    const dirsToRefresh = new Set<string>();
    if (oldDirId && oldDirId !== newDirId) dirsToRefresh.add(oldDirId);
    dirsToRefresh.add(newDirId);
    for (const did of dirsToRefresh) {
      for (const sid of siblingIds(this.state, did, item.id)) {
        await this.refreshRelatedFrontmatter(sid);
      }
    }

    return true;
  }

  private async refreshRelatedFrontmatter(itemId: string): Promise<void> {
    const path = this.state.itemPaths[itemId];
    const dirId = this.state.itemDirIds[itemId];
    if (!path || !dirId) return;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const related = siblingWikilinks(this.state, dirId, itemId);
    try {
      await this.app.fileManager.processFrontMatter(file, (fm) => {
        if (related.length === 0) {
          delete fm.fixei_related;
        } else {
          fm.fixei_related = related;
        }
      });
    } catch (e) {
      console.warn('[fixei-sync] refresh related failed', {
        itemId, path, err: (e as Error).message,
      });
    }
  }

  private async syncAttachments(itemUuid: string, attachments: FixeiAttachment[]): Promise<void> {
    const root = this.settings.vaultFolder;
    const dir = normalizePath([root, ATTACHMENTS_DIR, itemUuid].join('/'));
    const prevByUuid = this.state.attachments[itemUuid] ?? {};
    const nextByUuid: Record<string, { name: string; size: number | null }> = {};
    const keepFilenames = new Set<string>();

    if (attachments.length > 0) await this.ensureFolder(dir);

    for (const att of attachments) {
      const safeName = sanitize(att.name);
      const path = normalizePath([dir, safeName].join('/'));
      keepFilenames.add(safeName);
      nextByUuid[att.uuid] = { name: safeName, size: att.size };

      const prev = prevByUuid[att.uuid];
      const existing = this.app.vault.getAbstractFileByPath(path);
      const sameSize = prev && prev.size === att.size && prev.name === safeName;
      if (existing instanceof TFile && sameSize) continue;

      try {
        const bytes = await fetchAttachmentBytes(this.settings, itemUuid, att.uuid);
        if (existing instanceof TFile) {
          await this.app.vault.modifyBinary(existing, bytes);
        } else {
          await this.app.vault.createBinary(path, bytes);
        }
      } catch (e) {
        console.error('[fixei-sync] attachment download failed', {
          item: itemUuid, attUuid: att.uuid, name: att.name, err: (e as Error).message,
        });
      }
    }

    // Limpa attachments que sumiram do item OU foram renomeados (uuid sumiu
    // do payload). Como cada item tem sua pasta isolada, é seguro varrer.
    const folder = this.app.vault.getAbstractFileByPath(dir);
    if (folder instanceof TFolder) {
      for (const child of folder.children.slice()) {
        if (child instanceof TFile && !keepFilenames.has(child.name)) {
          await this.app.vault.delete(child);
        }
      }
      // Se ficou vazia (sem attachments), remove a pasta
      if (attachments.length === 0) {
        const refreshed = this.app.vault.getAbstractFileByPath(dir);
        if (refreshed instanceof TFolder && refreshed.children.length === 0) {
          await this.app.vault.delete(refreshed);
        }
      }
    }

    if (attachments.length === 0) {
      delete this.state.attachments[itemUuid];
    } else {
      this.state.attachments[itemUuid] = nextByUuid;
    }
  }

  private async reconcilePaths(): Promise<void> {
    let renamed = 0;
    for (const [itemId, oldPath] of Object.entries(this.state.itemPaths)) {
      const file = this.app.vault.getAbstractFileByPath(oldPath);
      if (!(file instanceof TFile)) continue;

      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      const dirId = fm?.fixei_directory_id as string | undefined;
      if (!dirId || !this.state.directoriesCache[dirId]) continue;

      // Stub: buildPath só usa directory_id (caminho) e title (filename).
      const stub = { id: itemId, directory_id: dirId, title: file.basename } as FixeiItem;
      const newPath = buildPath(stub, this.state.directoriesCache, this.settings.vaultFolder);
      if (newPath === oldPath) continue;

      const collision = this.app.vault.getAbstractFileByPath(newPath);
      if (collision && collision !== file) continue;  // não sobrescreve

      try {
        await this.ensureFolder(parentFolder(newPath));
        await this.app.fileManager.renameFile(file, newPath);
        this.state.itemPaths[itemId] = newPath;
        renamed += 1;
      } catch (e) {
        console.warn('[fixei-sync] reconcile rename failed', {
          itemId, oldPath, newPath, err: (e as Error).message,
        });
      }
    }
    if (renamed > 0) console.log('[fixei-sync] reconciled', { renamed });
  }

  private async ensureFolder(folderPath: string): Promise<void> {
    if (!folderPath || folderPath === '/') return;
    const existing = this.app.vault.getAbstractFileByPath(folderPath);
    if (existing instanceof TFolder) return;
    if (existing) return;
    try {
      await this.app.vault.createFolder(folderPath);
    } catch (_e) {
      // Race ou já existe — ignora.
    }
  }
}

function parentFolder(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx > 0 ? path.slice(0, idx) : '';
}

function withUuidSuffix(path: string, uuid: string): string {
  const short = uuid.slice(0, 6);
  const idx = path.lastIndexOf('.md');
  const base = idx > 0 ? path.slice(0, idx) : path;
  return `${base} (${short}).md`;
}
