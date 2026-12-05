import { z } from "zod";

/**
 * Importado só pelo efeito, **antes** de qualquer módulo que crie esquemas (o primeiro import do
 * painel): desliga a compilação JIT do Zod no navegador. Ao criar um esquema de objeto, o Zod 4
 * testa `Function("")` para decidir se pode compilar o validador; sob a CSP do painel (sem
 * `'unsafe-eval'`) o teste é bloqueado e gera um `securitypolicyviolation` de `script-src`, que o
 * e2e `editor-csp` recusa (T065, research R3). A opção é lida na criação de cada esquema, por isso
 * precisa vir primeiro. Sem JIT o Zod valida pelo caminho interpretado, com o mesmo resultado. O
 * servidor não importa este módulo: lá não há CSP e o JIT ajuda.
 */
z.config({ jitless: true });
