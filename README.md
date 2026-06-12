# Fixei Sync — Obsidian Plugin

Sincroniza items de [Fixei.app](https://fixei.app) com um vault Obsidian local.

**Status (fase 1 / beta):** somente leitura — Fixei → Obsidian. Push reverso (editar no Obsidian e mandar de volta) virá na fase 2.

> ⚠️ **Beta.** Edições feitas dentro do Obsidian em arquivos sincronizados **são sobrescritas** na próxima sync sem aviso. Crie arquivos novos fora da pasta `Fixei/` se quiser editar sem perder trabalho.

## Instalação (via BRAT)

Enquanto o plugin não está na store oficial do Obsidian, a forma mais fácil de instalar é via **[BRAT](https://github.com/TfTHacker/obsidian42-brat)** (Beta Reviewers Auto-update Tool):

1. No Obsidian: **Settings → Community plugins → Browse** → busca **BRAT** → Install → Enable.
2. **Cmd/Ctrl+P** → roda o comando **"BRAT: Add a beta plugin for testing"**.
3. Cola este repositório: `eduardocbabo/fixei-obsidian-plugin` → **Add Plugin**.
4. Vai em **Settings → Community plugins** → ativa **Fixei Sync**.
5. Aba **Fixei Sync** na sidebar → gera um token em [fixei.app/conta/api/](https://fixei.app/conta/api/) (escopo *Leitura + escrita*) → cola → **Sync**.

A partir daí o BRAT atualiza o plugin sozinho a cada release nova.

## Como funciona

- Você gera um token de API em `fixei.app/conta/api/` (escopo "Leitura + escrita").
- Configura o token na aba "Fixei Sync" do Obsidian.
- Plugin chama `GET /api/sync/changes` periodicamente e materializa items como arquivos `.md` em `Fixei/` (configurável).
- Hierarquia de diretórios do Fixei vira hierarquia de pastas do vault.
- Cada `.md` tem frontmatter YAML com `fixei_uuid`, `fixei_directory_id`, `tags`, etc.
- Tombstones do Fixei (items deletados) deletam o arquivo correspondente.

## Tipos suportados

| Tipo Fixei            | Como aparece no Obsidian                        |
| --------------------- | ----------------------------------------------- |
| `markdown`            | Markdown puro                                   |
| `txt`                 | Texto cru                                       |
| `checklist`           | Markdown (já é `- [ ]` natural)                 |
| `sql`, `code_snippet` | Code fence com linguagem do metadata            |
| `prompt`              | Code fence                                      |
| `link`                | `[título](url)` + og description se houver      |
| `page`, `diagram`, `table`, `files` | Readonly, JSON cru num code block |

## Dev

```bash
cd ~/mvp/fixei-obsidian-plugin
npm install
npm run dev          # watch mode, produz main.js
```

Pra testar no Obsidian:

1. Crie um vault de teste em `~/ObsidianTestVault/` (ou use seu vault real, por sua conta e risco).
2. Symlink o build:

   ```bash
   mkdir -p ~/ObsidianTestVault/.obsidian/plugins/fixei-sync
   ln -sf ~/mvp/fixei-obsidian-plugin/main.js       ~/ObsidianTestVault/.obsidian/plugins/fixei-sync/main.js
   ln -sf ~/mvp/fixei-obsidian-plugin/manifest.json ~/ObsidianTestVault/.obsidian/plugins/fixei-sync/manifest.json
   ```

3. Abra o vault no Obsidian → Settings → Community plugins → ative "Fixei Sync".
4. Aba "Fixei Sync" → cole API URL + token → "Sync".

## Build de produção

```bash
npm run build
```

Gera `main.js` minificado. Pra publicar, commita `main.js`, `manifest.json`, `versions.json` e cria release no GitHub com tag = `version`.

## Limitações conhecidas (fase 1)

- Sync unidirecional (Fixei → Obsidian). Edições no Obsidian **são sobrescritas** na próxima sync sem aviso.
- Attachments (anexos binários) não são baixados — só o `attachments_count` aparece no frontmatter.
- Tipos `page`/`diagram`/`table`/`files` são readonly (JSON cru).
- Dois items com mesmo título no mesmo diretório → o segundo recebe sufixo `(uuid-curto)`.
- Token fica em `data.json` do plugin (cleartext). Se você sincroniza o vault com Obsidian Sync/iCloud, o token vai junto.
