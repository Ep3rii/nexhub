import type { PublicDepartment, PublicSystem } from "@nexhub/shared/site/directory-public";
import { searchDirectory } from "@nexhub/shared/site/directory-search";
import { describe, expect, it } from "vitest";

/**
 * T120 (FR-028, SC-004): a função de busca do bloco Diretório responde em menos de 500 ms por
 * tecla com 2.000 itens. Só a função: renderização e anúncio ficam fora da medida.
 */

const departments: PublicDepartment[] = Array.from({ length: 1000 }, (_, i) => ({
  id: i + 1,
  name: `Coordenação de Administração ${i}`,
  acronym: `CAD-${i}`,
  phone: `(61) 3333-${String(i).padStart(4, "0")}`,
  extension: String(70000 + i),
  email: `coordenacao${i}@exemplo.gov.br`,
  location: "Edifício Sede, 2º andar",
  manager: `Responsável da Seção ${i}`,
}));
const systems: PublicSystem[] = Array.from({ length: 1000 }, (_, i) => ({
  id: i + 1,
  name: `Sistema de Gestão ${i}`,
  description: "Solicitações, informações e relatórios. ".repeat(12),
}));

describe("busca do diretório com 2.000 itens", () => {
  it.each([
    ["coordenacao de administracao 999", 1, 0],
    ["CAD-999", 1, 0],
    ["70999", 1, 0],
    ["(61) 3333-0999", 1, 0],
    ["sistema de gestão 999", 0, 1],
    ["nada disso existe", 0, 0],
  ])("%s: cada tecla em menos de 500 ms", (term, deps, syss) => {
    let slowest = 0;
    let last = searchDirectory({ departments, systems }, "");
    expect(last.departments.length + last.systems.length).toBe(2000);
    for (let n = 1; n <= term.length; n++) {
      // melhor de 3: uma pausa da máquina (outros testes em paralelo) não é tempo da busca
      let best = Number.POSITIVE_INFINITY;
      for (let run = 0; run < 3; run++) {
        const start = performance.now();
        last = searchDirectory({ departments, systems }, term.slice(0, n));
        best = Math.min(best, performance.now() - start);
      }
      slowest = Math.max(slowest, best);
    }
    expect([last.departments.length, last.systems.length]).toEqual([deps, syss]);
    expect(slowest).toBeLessThan(500);
  });
});
