/**
 * Documento resolvido de volta ao formato gravado (contracts/blocks.md, "Documento resolvido").
 *
 * A leitura do editor (`GET /site/pages/:id`) entrega o rascunho **resolvido**: ao lado de cada
 * `imageId` (props e `style.bg.image`) vem `image: { id, src, width, height }`, e os links `page`
 * ganham `slug`/`home`. O canvas usa esses dados para exibir, mas os esquemas do documento são
 * estritos (o servidor recusa com "Campos não reconhecidos"). Por isso o que é validado, gravado
 * (`PUT …/draft`) ou enviado à pré-visualização (`POST /site/preview`) passa antes por aqui.
 *
 * Só tira o que o servidor acrescenta; o resto do valor fica como está (a validação continua a
 * do esquema, sem afrouxar nada). Não altera o valor recebido.
 */
export function unresolve<T>(value: T): T {
  return strip(value) as T;
}

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip);
  if (typeof value !== "object" || value === null) return value;
  const o = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === "image" && Object.hasOwn(o, "imageId")) continue;
    if ((k === "slug" || k === "home") && o.kind === "page") continue;
    out[k] = strip(v);
  }
  return out;
}

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Devolve ao valor validado (`parsed`, sem os dados resolvidos) a imagem resolvida que `original`
 * trazia, quando o `imageId` continua o mesmo: o canvas segue exibindo a imagem depois de uma
 * edição que não a trocou. Vale para `props.image` e para `style.bg.image.image`.
 */
export function keepResolvedImage<T>(original: unknown, parsed: T, path: readonly string[] = []): T {
  let src: unknown = original;
  for (const k of path) src = isObject(src) ? src[k] : undefined;
  if (!isObject(src) || !isObject(src.image) || src.image.id !== src.imageId) return parsed;
  const resolved = src.image;
  const set = (target: unknown, depth: number): unknown => {
    if (!isObject(target)) return target;
    if (depth === path.length)
      return target.imageId === resolved.id ? { ...target, image: resolved } : target;
    const key = path[depth] as string;
    return Object.hasOwn(target, key) ? { ...target, [key]: set(target[key], depth + 1) } : target;
  };
  return set(parsed, 0) as T;
}
