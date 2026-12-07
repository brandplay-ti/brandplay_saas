import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { emptySponsorProfile, SponsorProfileFields } from "./SponsorProfileFields";

const comLinks = (social_links: Record<string, string>) => ({ ...emptySponsorProfile(), social_links });

describe("SponsorProfileFields: redes sociais", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invoke.mockReset();
    invoke.mockResolvedValue({ data: { stats: {} }, error: null });
  });
  afterEach(() => vi.useRealTimers());

  it("avisa que o TikTok é manual e não mostra o botão de atualizar dele", () => {
    render(<SponsorProfileFields value={emptySponsorProfile()} onChange={vi.fn()} showRegistration={false} />);
    expect(screen.getByText(/O TikTok não oferece consulta pública desses números/)).toBeInTheDocument();
    // Seis redes, cinco com busca automática.
    expect(screen.getAllByRole("button", { name: "Atualizar números desta rede" })).toHaveLength(5);
  });

  it("a busca automática ao colar a URL deixa o TikTok de fora", async () => {
    render(
      <SponsorProfileFields
        value={comLinks({ tiktok: "https://www.tiktok.com/@marca", youtube: "https://www.youtube.com/@marca" })}
        onChange={vi.fn()}
        showRegistration={false}
      />,
    );
    await act(async () => {
      vi.advanceTimersByTime(900);
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("fetch-social-stats", {
      body: { links: { youtube: "https://www.youtube.com/@marca" } },
    });
  });

  it("só com TikTok preenchido, nada é buscado", async () => {
    render(
      <SponsorProfileFields value={comLinks({ tiktok: "https://www.tiktok.com/@marca" })} onChange={vi.fn()} showRegistration={false} />,
    );
    await act(async () => {
      vi.advanceTimersByTime(900);
    });
    expect(invoke).not.toHaveBeenCalled();
  });
});
