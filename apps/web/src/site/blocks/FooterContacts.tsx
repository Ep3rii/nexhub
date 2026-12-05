/**
 * Bloco `FooterContacts` do site público (contracts/blocks.md, "FooterContacts (v1)"; FR-025).
 *
 * Exibido como `<address>` (sem itálico). Os campos vazios não aparecem e, sem nenhum campo
 * preenchido, o bloco não aparece. O endereço aceita quebras de linha (`\n` → `<br>`). Telefones
 * e e-mails viram links `tel:`/`mailto:` montados por `SiteLink`/`hrefFor`; um número ou endereço
 * que não passa na conferência aparece só como texto.
 */
import { Fragment } from "react";
import { SiteLink } from "../render/Link.tsx";
import type { BlockComponentProps } from "../render/registry.ts";
import { textOf } from "./Image.tsx";

/** Limites do formato (contracts/blocks.md); acima deles o excedente é ignorado. */
const MAX_CONTACTS = 10;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

interface Contact {
  index: number;
  label: string | null;
  value: string;
}

/** Lista de contatos `{ label, <campo> }` conferida; os sem valor somem. */
function contactsOf(raw: unknown, field: "number" | "address", max: number): Contact[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_CONTACTS).flatMap((item, index) => {
    if (!isObject(item)) return [];
    const value = textOf(item[field], max);
    if (value === null) return [];
    return [{ index, label: textOf(item.label, 40), value }];
  });
}

function ContactList({ items, linkOf }: { items: Contact[]; linkOf: (value: string) => unknown }) {
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1">
      {items.map((item) => (
        // A posição no documento é a identidade do contato (o formato não tem ids).
        <li key={item.index}>
          {item.label !== null && <>{item.label}: </>}
          <SiteLink link={linkOf(item.value)} className="underline underline-offset-2 hover:no-underline">
            {item.value}
          </SiteLink>
        </li>
      ))}
    </ul>
  );
}

export function FooterContacts({ className, props }: BlockComponentProps) {
  const title = textOf(props.title, 80);
  const address = textOf(props.address, 300);
  const hours = textOf(props.hours, 200);
  const phones = contactsOf(props.phones, "number", 30);
  const emails = contactsOf(props.emails, "address", 254);
  if (title === null && address === null && hours === null && phones.length === 0 && emails.length === 0)
    return null;

  const lines = address === null ? [] : address.split("\n");

  return (
    <address className={`${className} nx-contacts flex min-w-0 flex-col gap-2 break-words not-italic`}>
      {title !== null && <h2 className="text-base font-semibold">{title}</h2>}
      {lines.length > 0 && (
        <p>
          {lines.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: as linhas do endereço não têm id
            <Fragment key={i}>
              {i > 0 && <br />}
              {line}
            </Fragment>
          ))}
        </p>
      )}
      <ContactList items={phones} linkOf={(number) => ({ kind: "tel", number })} />
      <ContactList items={emails} linkOf={(address) => ({ kind: "email", address })} />
      {hours !== null && <p>{hours}</p>}
    </address>
  );
}
