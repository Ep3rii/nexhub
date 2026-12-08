import { FileUp } from "lucide-react";
import { type ChangeEvent, type ReactElement, type RefObject, useId } from "react";

interface ImportFileFieldProps {
  file: File | null;
  error: string | null;
  disabled: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onChoose: (file: File) => void;
}

export function ImportFileField({
  file,
  error,
  disabled,
  inputRef,
  onChoose,
}: ImportFileFieldProps): ReactElement {
  const id = useId();

  function chooseFile(event: ChangeEvent<HTMLInputElement>): void {
    const chosen = event.target.files?.[0];
    // sem limpar, escolher de novo o mesmo arquivo (corrigido no Excel) não avisaria a tela
    event.target.value = "";
    if (!chosen) return;
    // uma conferência que terminou com a janela de arquivos aberta levou o foco ao resultado, que vai sair da tela
    event.target.focus();
    onChoose(chosen);
  }

  return (
    <div className="flex flex-col gap-2">
      <ul id={`${id}-ajuda`} className="list-disc pl-5 text-ink-800">
        <li>No Excel, salve como "CSV UTF-8 (delimitado por vírgulas)".</li>
        <li>As colunas precisam estar separadas por ponto e vírgula (;).</li>
        <li>O arquivo pode ter até 2 MB e 2.000 linhas.</li>
        <li>Itens que não estão no arquivo nunca são apagados.</li>
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        {/* `relative` prende o campo escondido ao botão: sem isso, focá-lo rolaria a página */}
        <label
          htmlFor={id}
          aria-disabled={disabled || undefined}
          className="relative inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-ink-400 bg-white px-4 py-2 text-sm font-medium text-ink-900 hover:bg-ink-100 has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-700 aria-disabled:cursor-wait aria-disabled:opacity-70"
        >
          <FileUp aria-hidden="true" className="size-4" />
          Escolher arquivo
          <input
            ref={inputRef}
            id={id}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-erro ${id}-escolhido ${id}-ajuda`}
            onChange={chooseFile}
          />
        </label>
        <p id={`${id}-escolhido`} role="status" className="min-w-0 wrap-anywhere text-ink-800">
          {file ? `Arquivo escolhido: ${file.name}` : "Nenhum arquivo escolhido"}
        </p>
      </div>
      <div id={`${id}-erro`}>
        {error ? (
          <p role="alert" className="text-sm font-medium text-red-800">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
