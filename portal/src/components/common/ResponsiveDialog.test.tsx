import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';

let celular = false;
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => celular }));

import { Button } from '@/components/ui/button';
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
  ResponsiveDialogTrigger,
} from './ResponsiveDialog';

function Formulario() {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <p data-testid="estado">{aberto ? 'aberto' : 'fechado'}</p>
      <ResponsiveDialog open={aberto} onOpenChange={setAberto}>
        <ResponsiveDialogTrigger asChild>
          <Button>Nova oportunidade</Button>
        </ResponsiveDialogTrigger>
        <ResponsiveDialogContent>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>Nova oportunidade</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>Cadastre uma oportunidade.</ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <ResponsiveDialogBody>
            <label htmlFor="marca">Marca</label>
            <input id="marca" />
          </ResponsiveDialogBody>
          <ResponsiveDialogFooter>
            <ResponsiveDialogClose asChild>
              <Button variant="outline">Cancelar</Button>
            </ResponsiveDialogClose>
            <Button>Criar</Button>
          </ResponsiveDialogFooter>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </>
  );
}

async function abrir() {
  fireEvent.click(screen.getByRole('button', { name: 'Nova oportunidade' }));
  return screen.findByRole('dialog');
}

describe.each([
  ['desktop', false],
  ['celular', true],
])('ResponsiveDialog no %s', (_, modo) => {
  beforeEach(() => {
    celular = modo;
  });

  it('abre com título, descrição, corpo rolável e rodapé', async () => {
    render(<Formulario />);
    const dialogo = await abrir();
    expect(dialogo).toHaveAccessibleName('Nova oportunidade');
    expect(dialogo).toHaveAccessibleDescription('Cadastre uma oportunidade.');
    const corpo = dialogo.querySelector('[data-responsive-dialog-body]');
    expect(corpo).toHaveClass('overflow-y-auto');
    expect(within(dialogo).getByRole('button', { name: 'Criar' })).toBeInTheDocument();
  });

  it('Cancelar fecha', async () => {
    render(<Formulario />);
    const dialogo = await abrir();
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
    // O vaul só desmonta depois da animação de saída, que o jsdom não roda:
    // vale o pedido de fechar (onOpenChange(false)).
    await waitFor(() => expect(screen.getByTestId('estado')).toHaveTextContent('fechado'));
  });

  it('Esc fecha', async () => {
    render(<Formulario />);
    const dialogo = await abrir();
    fireEvent.keyDown(dialogo, { key: 'Escape' });
    // O vaul só desmonta depois da animação de saída, que o jsdom não roda:
    // vale o pedido de fechar (onOpenChange(false)).
    await waitFor(() => expect(screen.getByTestId('estado')).toHaveTextContent('fechado'));
  });
});

describe('ResponsiveDialog: o que muda entre os modos', () => {
  it('desktop: diálogo centrado com altura máxima', async () => {
    celular = false;
    render(<Formulario />);
    const dialogo = await abrir();
    expect(dialogo).toHaveClass('max-h-[90dvh]');
    expect(dialogo).not.toHaveAttribute('data-vaul-drawer');
  });

  it('celular: gaveta de baixo (vaul)', async () => {
    celular = true;
    render(<Formulario />);
    const dialogo = await abrir();
    expect(dialogo).toHaveClass('max-h-[96dvh]');
    expect(dialogo).toHaveAttribute('data-vaul-drawer');
  });
});
