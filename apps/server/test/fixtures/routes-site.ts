import type { RouteFixtures } from "./routes.ts";

/**
 * Fixtures das rotas do módulo `site` para a varredura de autorização (T044; research.md,
 * "Fixtures"; quickstart, cenário 8). Cada história registra aqui as rotas que cria: páginas e
 * revisão (T057), site público (T098), menu, cabeçalho e rodapé (T112), versões dos globais
 * (T137), tema, seções salvas e modelos (T155). A varredura passa por anônimo, sessão `site`, sem
 * permissão, com permissão e perfil restrito a área; as respostas que listam documentos não podem
 * trazer id nem título de página fora da área nem de seção pessoal de outra pessoa.
 * Documentos válidos para os corpos vêm de `../helpers/site-docs.ts`.
 */
export const SITE_ROUTE_FIXTURES = {} satisfies RouteFixtures;
