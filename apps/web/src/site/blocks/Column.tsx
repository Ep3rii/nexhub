/**
 * Contêiner `Column` do site público (contracts/blocks.md, "Column (v1)").
 *
 * Sem props: só aparece como filha direta de `Section` (o `renderDoc` garante) e recebe a lista
 * de filhos já montada pelo `renderSlot`. A classe fixa `nx-col` é o gancho da folha gerada para a
 * ordem das colunas empilhadas (`.nx-n-<seção> > .nx-col:nth-child(n){order:…}`); `min-w-0`
 * impede que um conteúdo largo (tabela, imagem) estoure a trilha da grade da seção. Fundo e
 * espaçamentos próprios vêm do `style` do nó, pela folha gerada.
 */
import type { BlockComponentProps } from "../render/registry.ts";

export function Column({ className, children }: BlockComponentProps) {
  return <div className={`${className} nx-col flex min-w-0 flex-col`}>{children}</div>;
}
