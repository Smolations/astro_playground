defmodule AstroPlayground.KernelFilesTest do
  # One test per required kernel, so a run with missing kernels fails once per
  # missing file and lists them all. (The SPICE data tests skip themselves in
  # that case; see SpiceCase.)
  use ExUnit.Case, async: true

  alias AstroPlayground.Kernels

  @moduletag :spice

  for file <- Enum.filter(Kernels.files(), &Kernels.required?/1) do
    @file_rel file
    test "#{file} is on disk" do
      path = Kernels.dest(@file_rel)

      assert File.exists?(path), """
      missing NAIF kernel: #{path}
      Fetch every missing kernel at once with `mix ecto.setup` (or
      `mix run -e "AstroPlayground.Kernels.fetch()"`). If it now 404s, NAIF
      renamed it; run `mix astro.preflight` for guidance.
      """
    end
  end
end
