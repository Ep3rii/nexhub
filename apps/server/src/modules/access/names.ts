/**
 * Comparação de nomes únicos de perfis e áreas. O `COLLATE NOCASE` do SQLite só ignora
 * maiúsculas em ASCII ("Ç" ≠ "ç"); aqui a comparação segue o português, e o índice único do
 * banco continua valendo para o caso ASCII.
 */
export function foldName(name: string): string {
  return name.normalize("NFC").trim().toLocaleLowerCase("pt-BR");
}
