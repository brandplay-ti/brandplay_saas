import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { NavModule } from '@/lib/navegacao';

// Fluxo do "Mais" no celular (MOB-02): a BottomNav abre o MenuMobile, que
// mostra os mesmos itens da barra lateral e fecha ao escolher uma página.
const signOut = vi.fn(async () => ({ error: null }));
let modulos: NavModule[] = [];
let equipeDaPlataforma = false;

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { signOut: () => signOut() } },
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { email: 'ana@exemplo.com', user_metadata: { full_name: 'Ana Souza' } },
  }),
}));
vi.mock('@/hooks/useOrganization', () => ({
  useOrganization: () => ({
    can: (m: NavModule) => modulos.includes(m),
    clientType: 'agencia',
    isAdmin: true,
    loading: false,
  }),
}));
vi.mock('@/hooks/usePlatformAdmin', () => ({
  usePlatformRole: () => ({ isPlatformStaff: equipeDaPlataforma }),
}));
vi.mock('@/components/admin/ClientSelector', () => ({
  ClientSelector: () => <button type="button">Selecionar cliente</button>,
}));
vi.mock('@/components/organization/OrganizationSwitcher', () => ({
  OrganizationSwitcher: () => <button type="button">Organização ativa</button>,
}));

import { BottomNav } from './BottomNav';
import { gruposVisiveis } from '@/lib/navegacao';

function RotaAtual() {
  return <p data-testid="rota">{useLocation().pathname}</p>;
}

function tela() {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route path="/" element={<p>início público</p>} />
        <Route path="*" element={<RotaAtual />} />
      </Routes>
      <BottomNav />
    </MemoryRouter>,
  );
}

async function abrirMenu() {
  fireEvent.click(screen.getByRole('button', { name: 'Mais' }));
  return screen.findByRole('dialog');
}

describe('MenuMobile', () => {
  beforeEach(() => {
    modulos = ['crm', 'vendas', 'operacional', 'financeiro', 'team'];
    equipeDaPlataforma = false;
    signOut.mockClear();
  });

  it('mostra os mesmos itens da barra lateral', async () => {
    tela();
    const menu = await abrirMenu();
    const esperados = gruposVisiveis({
      can: (m) => modulos.includes(m),
      isAdmin: true,
      loading: false,
      isPlatformAdmin: false,
    }).flatMap((g) => g.items.map((i) => i.title));
    const nav = within(menu).getByRole('navigation', { name: 'Menu completo' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => l.textContent?.trim()),
    ).toEqual(esperados);
  });

  it('papel sem equipe não vê Administração', async () => {
    modulos = ['crm', 'vendas'];
    tela();
    const menu = await abrirMenu();
    expect(within(menu).queryByRole('link', { name: 'Equipe' })).toBeNull();
    expect(within(menu).queryByText('Administração')).toBeNull();
  });

  it('fecha ao escolher uma página', async () => {
    tela();
    const menu = await abrirMenu();
    fireEvent.click(within(menu).getByRole('link', { name: 'Equipe' }));
    expect(screen.getByTestId('rota')).toHaveTextContent('/dashboard/equipe');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'Mais' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('mostra a conta e Sair encerra a sessão', async () => {
    tela();
    const menu = await abrirMenu();
    expect(within(menu).getByText('Ana Souza')).toBeInTheDocument();
    expect(within(menu).getByText('ana@exemplo.com')).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('button', { name: 'Sair' }));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
    expect(await screen.findByText('início público')).toBeInTheDocument();
  });

  it('equipe da plataforma vê o seletor de cliente e o atalho do admin', async () => {
    equipeDaPlataforma = true;
    tela();
    const menu = await abrirMenu();
    expect(within(menu).getByRole('button', { name: 'Selecionar cliente' })).toBeInTheDocument();
    expect(within(menu).getByRole('link', { name: 'Admin da plataforma' })).toBeInTheDocument();
  });
});
