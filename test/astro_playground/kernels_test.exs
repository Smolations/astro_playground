defmodule AstroPlayground.KernelsTest do
  use ExUnit.Case, async: true

  import ExUnit.CaptureIO
  alias AstroPlayground.Kernels

  @meta_kernel "priv/kernels/meta_kernels/meta_kernel.tm"

  # The furnsh'd paths listed in the meta-kernel's KERNELS_TO_LOAD block.
  defp meta_kernel_files do
    File.read!(@meta_kernel)
    |> then(&Regex.scan(~r/'\$KERNELS\/([^']+)'/, &1))
    |> Enum.map(fn [_, path] -> path end)
  end

  describe "manifest ↔ meta-kernel sync" do
    # The three files that must agree when a kernel is added or renamed (see the
    # add-moon-system skill): the Kernels manifest, the meta-kernel, and seeds.
    test "every kernel the meta-kernel loads is in the download manifest" do
      missing = meta_kernel_files() -- Kernels.files()
      assert missing == [], "meta_kernel.tm loads kernels that `mix ecto.setup` never downloads: #{inspect(missing)}"
    end

    test "every required kernel in the manifest is loaded by the meta-kernel" do
      unloaded = Enum.filter(Kernels.files(), &Kernels.required?/1) -- meta_kernel_files()
      assert unloaded == [], "downloaded but never furnsh'd: #{inspect(unloaded)}"
    end

    test "the manifest has no duplicates" do
      assert Kernels.files() == Enum.uniq(Kernels.files())
    end
  end

  describe "required?/1" do
    test "kernels SPICE loads are required; metadata is optional" do
      for f <- ~w(lsk/naif0012.tls pck/pck00010.tpc spk/planets/de432s.bsp x/earth.bpc), do: assert(Kernels.required?(f))
      for f <- ~w(lsk/aareadme.txt spk/asteroids/codes_300ast_20100725.cmt), do: refute(Kernels.required?(f))
    end
  end

  describe "parse_name/1" do
    test "splits a NAIF kernel name into prefix, version and suffix" do
      assert %{prefix: "jup", version: 365, suffix: ""} = Kernels.parse_name("jup365.bsp")
      assert %{prefix: "ura", version: 116, suffix: "xl"} = Kernels.parse_name("ura116xl.bsp")
      assert %{prefix: "mar", version: 99, suffix: "s"} = Kernels.parse_name("mar099s.bsp")
    end

    test "nil for anything that isn't a versioned .bsp" do
      assert Kernels.parse_name("naif0012.tls") == nil
      assert Kernels.parse_name("aareadme.txt") == nil
    end
  end

  describe "preflight/1 (NAIF stubbed, no network)" do
    defp stub_statuses(statuses) do
      Req.Test.stub(Kernels, fn conn ->
        file = String.replace_prefix(conn.request_path, URI.parse(Kernels.url_root()).path <> "/", "")
        Plug.Conn.send_resp(conn, Map.get(statuses, file, 200), "")
      end)
    end

    test "ok when every file is reachable" do
      stub_statuses(%{})
      capture_io(fn -> assert {:ok, _results} = Kernels.preflight(["lsk/naif0012.tls", "lsk/aareadme.txt"]) end)
    end

    test "a missing optional file only warns" do
      stub_statuses(%{"lsk/aareadme.txt" => 404})

      out =
        capture_io(fn ->
          assert {:ok, _} = Kernels.preflight(["lsk/naif0012.tls", "lsk/aareadme.txt"])
        end)

      assert out =~ "warning: optional file missing (HTTP 404): lsk/aareadme.txt"
    end

    test "a missing required kernel fails, with rename guidance" do
      stub_statuses(%{"spk/satellites/jup365.bsp" => 404})

      out =
        capture_io(fn ->
          assert {:error, [%{file: "spk/satellites/jup365.bsp", status: 404, required: true}]} =
                   Kernels.preflight(["spk/satellites/jup365.bsp", "lsk/aareadme.txt"])
        end)

      assert out =~ "Preflight FAILED"
      assert out =~ "a_old_versions"
    end
  end
end
