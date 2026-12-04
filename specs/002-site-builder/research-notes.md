# Notas da pesquisa inicial (2026-12-04)

> **Histórico. Superado pela D1 (2026-12-04)**: o Puck saiu do plano por completo. Tudo o que
> abaixo trata do Puck (iframe, espelhamento de estilos, `overrides`, `usePuck`, dicionário de
> textos, CLI, `no-external.css`) **não vale mais** e não deve orientar tarefas. As decisões
> vigentes estão em [research.md](research.md) (R2: editor próprio sobre `@dnd-kit`; R3: CSP
> estrita sem exceção) e no [plan.md](plan.md). Este arquivo fica só como registro dos riscos
> levantados na primeira rodada.

Insumo para o `/speckit-plan` da fase 002. Gerado por pesquisa em quatro frentes (site de
referência, sistema legado como referência funcional, código atual do Nexhub e Puck). Os números
de tamanho de bundle foram medidos fora do projeto e precisam ser reconfirmados no plano.

## 4. RISCOS TÉCNICOS (para o /speckit-plan)

1. **CSP: alto. O editor quebra.**
   - O Puck cria `<style>` sem nonce no iframe, no espelhamento de estilos e no overlay. O dnd-kit também cria, e o Puck não repassa o nonce a ele. Issue aberta e sem resposta: https://github.com/puckeditor/puck/issues/1906
   - **Mitigação:** (a) servir o editor num documento HTML separado com CSP relaxada só para estilos; ou (b) aplicar um patch local que passe o nonce. Registrar a decisão de segurança.
   - Usar `@puckeditor/core/no-external.css`, porque o CSS padrão faz `@import` de `cdn.puck.run`.
   - Criar um teste e2e do editor com a CSP real. O servidor do Vite não aplica CSP.
2. **Acessibilidade: alto.**
   - Não há arrastar pelo teclado (só `PointerSensor`; issue #1953). Há controles sem nome acessível (#1952, #1807, #269, #327-329).
   - **Mitigação:** botões "mover acima/abaixo" e "inserir depois" via `overrides` e `usePuck().dispatch`; correção dos rótulos; axe no `admin.spec.ts`.
3. **Bundle público: alto.**
   - O `<Render>` do Puck, importado pela entrada principal, puxa cerca de 262 KB gzip, praticamente o editor inteiro. A entrada `/rsc` (cerca de 191 KB) não é documentada para uso no navegador.
   - **Mitigação:** um renderizador próprio que mapeia `type` para o componente da lista fechada; blocos numa pasta neutra; editor só via `lazy()` no admin; acrescentar `@puckeditor|@dnd-kit|tiptap` à verificação do `bundle.test.ts`.
4. **Estabilidade da versão 0.x: médio/alto.**
   - Há mudanças incompatíveis a cada minor, e `overrides` e `plugins` são experimentais.
   - **Mitigação:** versão exata; uma camada de adaptação; `schemaVersion` por página e por bloco, com migrações próprias (`migrate`/`transformProps`); testes de contrato do JSON.
   - Usar slots, não `zones` (descontinuado).
5. **Validação: médio.**
   - O Puck não valida dados.
   - **Mitigação:** esquemas Zod por bloco em `packages/shared`, aplicados recursivamente aos slots, com limite de profundidade e de tamanho.
6. **Cadeia de suprimentos: médio.**
   - `@puckeditor/cli: "latest"`, `happy-dom`, 141 pacotes e cerca de 61 MB.
   - **Mitigação:** lockfile fixo, `npm audit` e Puck só no build do web.
7. **Tradução do editor: médio.**
   - O Puck não traz idiomas prontos: são cerca de 75 chaves do `dictionary` a traduzir, e algumas strings estão fixas no código.
8. **Backup e restauração.**
   - Índices ou tabelas de busca (FTS) e triggers só podem ser criados por migração, porque a restauração remove o que não vier delas.
   - Arquivos enviados ficam numa pasta declarada em `backup.paths`.

**Divergências entre os relatórios:**
- O relatório do Puck cita WCAG 2.1 e a constituição exige 2.2. Vale 2.2.
- Os números de bundle e as linhas de `dist/index.js` foram medidos numa pasta de rascunho e não foram reproduzidos no projeto.
- Os riscos de CSP do relatório "nexhub" eram suposição. O relatório "puck" os confirmou no código do pacote.