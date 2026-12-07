defmodule Mix.Tasks.Astro.Kernels.CheckTest do
  use ExUnit.Case, async: true

  import ExUnit.CaptureIO
  alias AstroPlayground.NaifStub

  # A fake NAIF: newer variants of some kernels, each with a .cmt saying which
  # bodies and years it covers. Mirrors the real traps (ura116xl dropped the
  # Uranian majors; nep105 is Nereid only, not a Triton replacement).
  setup do
    NaifStub.stub(%{
      "spk/planets/" => NaifStub.listing(~w(de432s.bsp de440s.bsp)),
      "spk/satellites/" =>
        NaifStub.listing(~w(jup365.bsp jup380.bsp ura116xl.bsp nep097.bsp nep105.bsp mar099s.bsp plu060.bsp)),
      "spk/satellites/a_old_versions/" => NaifStub.listing(~w(jup310.bsp sat427.bsp ura111.bsp)),
      # Jupiter: a clean superset that covers 2026 -> recommended.
      "spk/satellites/jup365.cmt" => NaifStub.cmt([501, 502, 503, 504, 505], {1900, 2100}),
      "spk/satellites/jup380.cmt" => NaifStub.cmt([501, 502, 503, 504, 505, 506], {1950, 2050}),
      # Uranus: the newer file drops the majors -> not a superset.
      "spk/satellites/a_old_versions/ura111.cmt" => NaifStub.cmt([701, 702, 703, 704, 705, 715], {1900, 2100}),
      "spk/satellites/ura116xl.cmt" => NaifStub.cmt([716, 717, 718], {1900, 2100}),
      # Neptune: nep105 is "newer" than nep097 but only has Nereid.
      "spk/satellites/nep097.cmt" => NaifStub.cmt([801], {1900, 2100}),
      "spk/satellites/nep105.cmt" => NaifStub.cmt([802], {1900, 2100})
      # de432s has no .cmt -> current coverage unknown.
    })

    :ok
  end

  test "reports upgrades, regressions and unknowns per kernel family" do
    out = capture_io(fn -> Mix.Tasks.Astro.Kernels.Check.run([]) end)

    # Jupiter: recommended upgrade, with the exact command to adopt it.
    assert out =~ "jup380.bsp: covers current ✓, epoch ✓, +1 more bodies  <== recommended"
    assert out =~ "-> upgrade available: mix astro.kernels.upgrade spk/satellites/jup365.bsp spk/satellites/jup380.bsp"

    # Uranus / Neptune: newer but narrower -> flagged, not recommended.
    assert out =~ "ura116xl.bsp: MISSING 701 702 703 704 705 715"
    assert out =~ "nep105.bsp: MISSING 801"
    assert out =~ "none is a clean superset"

    # Planets: no .cmt for the current kernel -> coverage can't be verified.
    assert out =~ "current bodies: unknown"
    assert out =~ "de440s.bsp: coverage unverified"

    # No newer same-family file -> up to date (an older jup310 doesn't count).
    assert out =~ ~r/Mars: spk\/satellites\/mar099s.bsp.*\n.*\n  up to date/
  end

  test "a target year outside a candidate's span fails its epoch check" do
    out = capture_io(fn -> Mix.Tasks.Astro.Kernels.Check.run(["2075"]) end)
    assert out =~ "Checking for newer kernels (target epoch 2075)"
    assert out =~ "jup380.bsp: covers current ✓, epoch ✗ (1950–2050)"
    refute out =~ "upgrade available: mix astro.kernels.upgrade spk/satellites/jup365.bsp"
  end
end
