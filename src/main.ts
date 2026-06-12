import { Notice, Plugin } from 'obsidian';
import { FixeiApiError } from './api';
import { FixeiSettingTab } from './settings';
import { SyncEngine } from './sync';
import {
  DEFAULT_SETTINGS,
  DEFAULT_STATE,
  FixeiSettings,
  VaultState,
} from './types';

interface PluginData {
  settings: FixeiSettings;
  state: VaultState;
}

export default class FixeiPlugin extends Plugin {
  settings!: FixeiSettings;
  state!: VaultState;
  private syncTimer: number | null = null;
  private syncing = false;

  async onload(): Promise<void> {
    await this.loadAll();

    this.addSettingTab(new FixeiSettingTab(this.app, this));

    this.addCommand({
      id: 'sync-now',
      name: 'Sincronizar agora',
      callback: () => this.syncNow(),
    });

    this.addCommand({
      id: 'rebuild-related',
      name: 'Reconstruir links de itens irmãos (fixei_related)',
      callback: () => this.rebuildRelated(),
    });

    this.addRibbonIcon('refresh-cw', 'Fixei: sincronizar', () => this.syncNow());

    this.scheduleAutoSync();

    // Roda uma sync inicial logo depois do layout estabilizar — evita disparar
    // I/O pesado durante onload e dá uma sensação responsiva pro user.
    this.app.workspace.onLayoutReady(() => {
      if (this.settings.apiToken) this.syncNow();
    });
  }

  onunload(): void {
    if (this.syncTimer !== null) {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
  }

  async loadAll(): Promise<void> {
    const data = (await this.loadData()) as Partial<PluginData> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(data?.settings ?? {}) };
    this.state = { ...DEFAULT_STATE, ...(data?.state ?? {}) };
  }

  async saveAll(): Promise<void> {
    const data: PluginData = { settings: this.settings, state: this.state };
    await this.saveData(data);
  }

  scheduleAutoSync(): void {
    if (this.syncTimer !== null) {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.settings.syncIntervalSec <= 0) return;
    this.syncTimer = window.setInterval(
      () => this.syncNow(),
      this.settings.syncIntervalSec * 1000,
    );
  }

  async rebuildRelated(): Promise<void> {
    if (!this.settings.apiToken) {
      new Notice('Fixei: configure o token de API nas opções.');
      return;
    }
    try {
      const engine = new SyncEngine(this.app, this.settings, this.state, () => this.saveAll());
      const result = await engine.rebuildRelated();
      new Notice(
        `Fixei: ${result.refreshed} item(ns) com fixei_related atualizado.`,
        5000,
      );
    } catch (err: unknown) {
      new Notice(`Fixei: falha ao reconstruir related: ${(err as Error).message}`, 8000);
      console.error('[fixei-sync] rebuildRelated', err);
    }
  }

  async syncNow(): Promise<void> {
    if (this.syncing) {
      new Notice('Fixei: sync já em andamento.');
      return;
    }
    if (!this.settings.apiToken) {
      new Notice('Fixei: configure o token de API nas opções.');
      return;
    }
    this.syncing = true;
    console.log('[fixei-sync] syncNow start', {
      lastServerTime: this.settings.lastServerTime,
      vaultFolder: this.settings.vaultFolder,
      dirsCacheSize: Object.keys(this.state.directoriesCache).length,
      itemsKnown: Object.keys(this.state.itemPaths).length,
    });
    try {
      const engine = new SyncEngine(this.app, this.settings, this.state, () => this.saveAll());
      const result = await engine.pullOnce();
      console.log('[fixei-sync] syncNow done', result);
      new Notice(
        `Fixei: ${result.pulled} atualizado(s), ${result.deleted} removido(s).`,
        5000,
      );
    } catch (err: unknown) {
      const msg =
        err instanceof FixeiApiError
          ? `Fixei sync falhou (HTTP ${err.status}): ${err.message.slice(0, 120)}`
          : `Fixei sync falhou: ${(err as Error).message ?? String(err)}`;
      new Notice(msg, 8000);
      console.error('[fixei-sync]', err);
    } finally {
      this.syncing = false;
    }
  }
}
