/**
 * Carga do painel em duas etapas: primeiro a configuração do Zod (`jitless`), **depois** o painel.
 *
 * O import de efeito no topo de `index.tsx` não basta: o empacotador separa os esquemas
 * compartilhados num chunk próprio, importado estaticamente pelo chunk do painel, e pela ordem dos
 * módulos ES esse chunk é avaliado **antes** do corpo de `index.tsx`. Os esquemas de objeto
 * criados ali ainda viam o JIT ligado e testavam `Function("")`, o que gera um
 * `securitypolicyviolation` de `script-src` sob a CSP do painel (e2e `editor-csp`). Com o
 * `import()` separado, a configuração termina antes de qualquer módulo do painel ser avaliado.
 *
 * Este módulo fica em `admin/` para que o chunk dele (e o do Zod) não entre no fecho do site
 * público (FR-061, `test/bundle.test.ts`).
 */
export async function loadAdmin() {
  await import("@nexhub/shared/schemas/zod-config");
  return import("./index.tsx");
}
