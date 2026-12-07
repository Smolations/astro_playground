defmodule Mix.Tasks.Astro.PreflightTest do
  use ExUnit.Case, async: true

  import ExUnit.CaptureIO
  alias AstroPlayground.NaifStub

  test "passes when NAIF serves every manifest file" do
    NaifStub.stub(%{}, 200)
    out = capture_io(fn -> assert :ok = Mix.Tasks.Astro.Preflight.run([]) end)
    assert out =~ "Preflight OK"
  end

  test "fails (non-zero) listing every unreachable required kernel at once" do
    NaifStub.stub(%{"spk/satellites/jup365.bsp" => 404, "spk/satellites/nep105.bsp" => 404}, 200)

    out =
      capture_io(fn ->
        assert_raise Mix.Error, ~r/Preflight failed/, fn -> Mix.Tasks.Astro.Preflight.run([]) end
      end)

    assert out =~ "2 required kernel(s) unreachable"
    assert out =~ "spk/satellites/jup365.bsp  (HTTP 404)"
    assert out =~ "spk/satellites/nep105.bsp  (HTTP 404)"
  end
end
