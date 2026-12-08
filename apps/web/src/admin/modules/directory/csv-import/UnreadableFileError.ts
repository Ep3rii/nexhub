/** O navegador não leu o arquivo: ele mudou, foi movido ou apagado depois de escolhido. */
export class UnreadableFileError extends Error {
  constructor(fileName: string, cause: unknown) {
    super(`O navegador não conseguiu ler o arquivo escolhido: ${fileName}`, { cause });
    this.name = "UnreadableFileError";
  }
}
