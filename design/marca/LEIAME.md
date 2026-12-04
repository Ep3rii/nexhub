# Nexhub — pacote de marca (SVG)

Todos os arquivos são SVG vetoriais, com textos convertidos em curvas (não dependem de fontes instaladas).
Fundos transparentes nas logos: o miolo dos nós é recortado por máscara, então funcionam sobre qualquer fundo.

## Pastas
- `01-logo/` — horizontal (principal), vertical, só símbolo, só letreiro e versões com descritor "INTRANET AUTO-HOSPEDADA".
  Sufixos: (nenhum) colorida p/ fundo claro · `-negativo` fundo escuro · `-mono-navy` · `-mono-branco` · `-mono-preto`.
  `nexhub-simbolo-reduzido*` = versão para 16–32 px.
- `02-icones/`
  - `app/` ícone do aplicativo (512 master) e versão pequena (≤ 32 px).
  - `web/` `favicon.svg` (alterna sozinho entre tema claro/escuro do navegador) e `apple-touch-icon.svg`.
  - `bandeja/` ícone da bandeja do sistema, 24 px, claro e escuro.
  - `linux/` `nexhub.svg` (hicolor/scalable/apps) e `nexhub-symbolic.svg` (hicolor/symbolic/apps).
  - `instalador/` imagens do assistente do Windows (lateral 164×314, cabeçalho 150×57) e banner 640×240.
    Inno Setup/NSIS pedem BMP: exporte esses SVGs para BMP no tamanho indicado (ex.: `rsvg-convert` + ImageMagick).
- `03-telas/` login (1440×900), splash (800×480), cabeçalho do painel admin (1440×72), estado vazio (480×372).
- `04-guia/` guia de marca: logotipo, área de proteção, tamanho mínimo, cores, tipografia, variações, ícones e usos incorretos.

## Cores
| Nome | HEX | Uso |
|---|---|---|
| Nexhub Navy | #1B1D5C | marca, títulos |
| Índigo | #3A3FB8 | botões, links, item ativo |
| Nexhub Ciano | #22CCEE | acento, nós, foco |
| Noite | #0C0E2E | fundos escuros |
| Tinta | #141634 | texto da interface |
| Ardósia | #5B6483 | texto secundário |
| Névoa | #E3E8F2 | bordas |
| Nuvem | #F4F6FB | fundo de páginas |

Gradiente: 135°, #22CCEE 0% → #3A3FB8 55% → #1B1D5C 100%.

## Tipografia
Letreiro: desenho próprio, monolinha (não reescrever com fonte). Interface: Inter (SIL OFL), com Segoe UI / Ubuntu como alternativa.

## Uso no React
```jsx
import logo from "./assets/nexhub-logo-horizontal.svg";
<img src={logo} alt="Nexhub" height={32} />
```
No `index.html`: `<link rel="icon" type="image/svg+xml" href="/favicon.svg">`.
