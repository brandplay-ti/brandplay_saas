/**
 * Links de contato da barra de ações do celular (MOB-13): ligar, WhatsApp e
 * e-mail do contato principal. Só gera o link que tem dado para isso.
 */

export interface LinksDeContato {
  ligar: string | null;
  whatsapp: string | null;
  email: string | null;
}

/**
 * Número só com dígitos e o código do país. Telefone brasileiro sem DDI
 * (10 ou 11 dígitos, com DDD) ganha o 55; com `+` ou já com DDI fica como está.
 */
export function telefoneInternacional(telefone: string | null | undefined): string | null {
  if (!telefone) return null;
  const digitos = telefone.replace(/\D/g, "");
  if (digitos.length < 8) return null;
  if (telefone.trim().startsWith("+")) return digitos;
  const semZero = digitos.replace(/^0+/, "");
  return semZero.length === 10 || semZero.length === 11 ? `55${semZero}` : semZero;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function linksDeContato(contato: { phone?: string | null; email?: string | null } | null | undefined): LinksDeContato {
  const numero = telefoneInternacional(contato?.phone);
  const email = contato?.email?.trim();
  return {
    ligar: numero ? `tel:+${numero}` : null,
    whatsapp: numero ? `https://wa.me/${numero}` : null,
    email: email && EMAIL.test(email) ? `mailto:${email}` : null,
  };
}
