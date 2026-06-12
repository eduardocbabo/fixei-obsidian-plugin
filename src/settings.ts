import { App, PluginSettingTab, Setting } from 'obsidian';
import type FixeiPlugin from './main';
import { DEFAULT_STATE } from './types';

export class FixeiSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: FixeiPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl('h2', { text: 'Fixei Sync' });
    containerEl.createEl('p', {
      text:
        'Sincronização Fixei → Obsidian (fase 1: somente leitura do Fixei pro vault). ' +
        'Push reverso será adicionado em versão futura.',
      cls: 'setting-item-description',
    });

    new Setting(containerEl)
      .setName('URL da API')
      .setDesc('Endereço base do Fixei. Default: https://fixei.app')
      .addText((t) =>
        t
          .setPlaceholder('https://fixei.app')
          .setValue(this.plugin.settings.apiBaseUrl)
          .onChange(async (v) => {
            this.plugin.settings.apiBaseUrl = (v || '').trim() || 'https://fixei.app';
            await this.plugin.saveAll();
          }),
      );

    new Setting(containerEl)
      .setName('Token de API')
      .setDesc('Gere em fixei.app/conta/api com escopo Leitura + escrita.')
      .addText((t) => {
        t.inputEl.type = 'password';
        t.inputEl.style.width = '100%';
        t.setPlaceholder('cole o token aqui')
          .setValue(this.plugin.settings.apiToken)
          .onChange(async (v) => {
            this.plugin.settings.apiToken = (v || '').trim();
            await this.plugin.saveAll();
          });
      });

    new Setting(containerEl)
      .setName('Pasta raiz no vault')
      .setDesc('Items serão criados dentro desta pasta. Default: Fixei')
      .addText((t) =>
        t
          .setPlaceholder('Fixei')
          .setValue(this.plugin.settings.vaultFolder)
          .onChange(async (v) => {
            this.plugin.settings.vaultFolder = (v || '').trim() || 'Fixei';
            await this.plugin.saveAll();
          }),
      );

    new Setting(containerEl)
      .setName('Auto-sync (segundos)')
      .setDesc('0 desliga — use "Sincronizar agora" manualmente.')
      .addText((t) =>
        t
          .setValue(String(this.plugin.settings.syncIntervalSec))
          .onChange(async (v) => {
            const n = parseInt(v, 10);
            if (Number.isFinite(n) && n >= 0) {
              this.plugin.settings.syncIntervalSec = n;
              await this.plugin.saveAll();
              this.plugin.scheduleAutoSync();
            }
          }),
      );

    new Setting(containerEl)
      .setName('Sincronizar agora')
      .addButton((b) =>
        b
          .setButtonText('Sync')
          .setCta()
          .onClick(() => this.plugin.syncNow()),
      );

    containerEl.createEl('h3', { text: 'Avançado' });

    new Setting(containerEl)
      .setName('Reset do estado local')
      .setDesc(
        'Limpa o cursor de sync e o mapa UUID→arquivo. Próxima sync puxa tudo de novo ' +
          '(pode duplicar arquivos se ainda existirem da sync anterior).',
      )
      .addButton((b) =>
        b
          .setButtonText('Reset')
          .setWarning()
          .onClick(async () => {
            this.plugin.state = { ...DEFAULT_STATE };
            this.plugin.settings.lastServerTime = null;
            await this.plugin.saveAll();
            this.display();
          }),
      );

    const lastSync = this.plugin.settings.lastServerTime;
    containerEl.createEl('p', {
      text: lastSync
        ? `Última sync: server_time = ${lastSync}`
        : 'Nenhuma sync realizada ainda.',
      cls: 'setting-item-description',
    });
  }
}
