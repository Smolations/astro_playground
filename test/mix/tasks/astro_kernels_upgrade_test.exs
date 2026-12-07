defmodule Mix.Tasks.Astro.Kernels.UpgradeTest do
  # Sync: points the Kernels paths at temp copies via app env, so the upgrade
  # runs end to end (verify, download, swap references) without touching the
  # real kernels or the tracked meta-kernel/manifest.
  use ExUnit.Case

  import ExUnit.CaptureIO
  alias AstroPlayground.{Kernels, NaifStub}

  @old "spk/satellites/jup365.bsp"
  @new "spk/satellites/jup380.bsp"

  setup do
    dir = Path.join(System.tmp_dir!(), "astro_upgrade_#{System.unique_integer([:positive])}")
    File.mkdir_p!(dir)
    meta = Path.join(dir, "meta_kernel.tm")
    manifest = Path.join(dir, "kernels.ex")
    File.cp!("priv/kernels/meta_kernels/meta_kernel.tm", meta)
    File.cp!("lib/astro_playground/kernels.ex", manifest)

    Application.put_env(:astro_playground, :kernels_paths,
      kernel_dir: Path.join(dir, "kernels"),
      meta_kernel: meta,
      manifest_source: manifest
    )

    on_exit(fn ->
      Application.delete_env(:astro_playground, :kernels_paths)
      File.rm_rf!(dir)
    end)

    %{meta: meta, manifest: manifest}
  end

  defp stub(new_cmt) do
    NaifStub.stub(%{
      "spk/satellites/jup365.cmt" => NaifStub.cmt([501, 502, 503, 504, 505], {1900, 2100}),
      "spk/satellites/jup380.cmt" => new_cmt,
      "spk/satellites/jup380.bsp" => "FAKE KERNEL BYTES"
    })
  end

  defp upgrade(args), do: capture_io(fn -> Mix.Tasks.Astro.Kernels.Upgrade.run(args) end)

  test "a covering superset is downloaded and swapped into both tracked files", %{meta: meta, manifest: manifest} do
    stub(NaifStub.cmt([501, 502, 503, 504, 505, 506], {1950, 2050}))

    out = upgrade([@old, @new])

    assert File.read!(Kernels.dest(@new)) == "FAKE KERNEL BYTES"
    for f <- [meta, manifest] do
      contents = File.read!(f)
      assert contents =~ @new
      refute contents =~ @old
    end

    assert out =~ "Coverage verified"
    assert out =~ "git checkout -b upgrade-kernel-jup365-to-jup380"
  end

  test "refuses a newer kernel that drops a body, changing nothing", %{meta: meta} do
    stub(NaifStub.cmt([501, 502, 503, 504], {1950, 2050}))
    before = File.read!(meta)

    assert_raise Mix.Error, ~r/does NOT cover all bodies.*\n.*Missing: 505/, fn -> upgrade([@old, @new]) end

    assert File.read!(meta) == before
    refute File.exists?(Kernels.dest(@new))
  end

  test "refuses a kernel whose timespan misses the target epoch" do
    stub(NaifStub.cmt([501, 502, 503, 504, 505], {1950, 2020}))
    assert_raise Mix.Error, ~r/timespan 1950–2020 does not cover target epoch 2026/, fn -> upgrade([@old, @new]) end
  end

  test "refuses a kernel that isn't referenced anywhere" do
    stub(NaifStub.cmt([501], {1950, 2050}))
    assert_raise Mix.Error, ~r/not referenced in the meta-kernel or manifest/, fn ->
      upgrade(["spk/satellites/foo123.bsp", @new])
    end
  end

  test "prints usage without both arguments" do
    assert_raise Mix.Error, ~r/Usage: mix astro.kernels.upgrade OLD NEW/, fn -> upgrade([@old]) end
  end
end
