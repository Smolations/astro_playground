defmodule AstroPlayground.SpiceCase do
  @moduledoc """
  For tests that hit the real NAIF kernels through priv/scripts/*.py. Tags the
  module `:spice`, which is excluded by default (`mix test --include spice`).

  If any required kernel is missing from disk, the module's tests are
  **skipped** rather than failing with SPICE errors. Each missing kernel is
  reported as its own failure by `AstroPlayground.KernelFilesTest`, so one run
  lists every kernel to fetch.

  Use with ConnCase for request specs: `use AstroPlayground.SpiceCase` alongside
  `use AstroPlaygroundWeb.ConnCase`.
  """

  use ExUnit.CaseTemplate

  using do
    quote do
      @moduletag :spice
      # Evaluated when the test module compiles (at the start of the run).
      if AstroPlayground.SpiceCase.missing_kernels() != [] do
        @moduletag skip: "NAIF kernels missing; see the KernelFilesTest failures for which"
      end

      import AstroPlayground.SpiceCase
    end
  end

  @doc "Required (furnsh'd) kernels from the manifest that aren't on disk."
  def missing_kernels do
    AstroPlayground.Kernels.files()
    |> Enum.filter(&AstroPlayground.Kernels.required?/1)
    |> Enum.reject(&File.exists?(AstroPlayground.Kernels.dest(&1)))
  end

  @doc "Angle in degrees between two 3-vectors."
  def angle_deg({ax, ay, az}, {bx, by, bz}) do
    dot = ax * bx + ay * by + az * bz
    na = :math.sqrt(ax * ax + ay * ay + az * az)
    nb = :math.sqrt(bx * bx + by * by + bz * bz)
    :math.acos(max(-1.0, min(1.0, dot / (na * nb)))) * 180 / :math.pi()
  end
end
