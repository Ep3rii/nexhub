# Nexhub: regras para escrever código

A constituição (`.specify/memory/constitution.md`) prevalece sobre este arquivo.

## Política de Clean Code

Vale para todo código novo ou alterado. Ao mexer num arquivo que ainda não cumpre, melhore a parte
tocada; não o faça crescer.

1. **Tamanho:** arquivos de até 200–300 linhas. Cada função tem um objetivo e cabe numa leitura rápida.
   Numa fábrica (`createXService`), a regra vale para cada função de dentro.
2. **Responsabilidade única:** cada classe, componente ou módulo principal no próprio arquivo. Nunca
   mais de uma classe por arquivo.
3. **Nomes buscáveis:** específicos e fáceis de achar com `grep`. Evite `data`, `helper`, `utils`,
   `handle`, `temp` e abreviações ambíguas.
4. **Comentários:** explicam o porquê de decisões, regras de negócio e restrições. Nunca repetem o código.
5. **Tipos explícitos** em parâmetros, retornos e estruturas públicas. Sem `any`.
6. **DRY:** extraia repetição real de regra ou comportamento, sem abstração prematura para caso único.
7. **TDD:** teste primeiro, falhando pelo motivo esperado; depois o código mínimo; depois refatore.
8. **Pastas previsíveis:** por domínio, como em `apps/server/src/modules/<módulo>/`.
9. **Injeção de dependência:** banco, relógio, logger, cliente HTTP e repositório chegam por parâmetro.
10. **Sem aninhamento profundo:** guarda e retorno antecipado; no máximo 2 níveis.
11. **Erros com contexto:** o que falhou, o valor recebido (quando seguro) e o que era esperado.
12. **Formatação:** Biome, sem exceção (`npm run lint`).
13. **Logs estruturados:** campos com contexto, nunca texto concatenado, segredos, tokens ou dados sensíveis.

### O que é conferido automaticamente

- `apps/server/test/clean-code-limits.test.ts`: 300 linhas por arquivo e uma classe por arquivo. O que
  já passava está em `apps/server/test/fixtures/clean-code-baseline.json`. Essa lista só diminui:
  não aumente números nem acrescente arquivos sem aprovação do responsável pelo projeto.
- Biome: complexidade cognitiva de até 15 nas pastas já refatoradas (`overrides` em `biome.json`).
  Acrescente a pasta ali ao terminar de refatorá-la.

O resto é conferido na revisão. Modelo a seguir: `apps/server/src/modules/directory/`.
