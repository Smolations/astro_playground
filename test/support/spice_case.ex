defmodule AstroPlayground.SpiceCase do
  @moduledoc """
  For tests that hit the real NAIF kernels through priv/scripts/*.py. Tags the
  module `:spice`, which is excluded by default (`mix test --include spice`), and
  checks once per module that every kernel the meta-kernel loads is on disk.

  Use with ConnCase for request specs: `use AstroPlayground.SpiceCase` alongside
  `use AstroPlaygroundWeb.ConnCase`.
  """

  use ExUnit.CaseTemplate

  using do
    quote do
      @moduletag :spice
      import AstroPlayground.SpiceCase
    end
  end

  setup_all do
    missing =
      AstroPlayground.Kernels.files()
      |> Enum.filter(&AstroPlayground.Kernels.required?/1)
      |> Enum.reject(&File.exists?(AstroPlayground.Kernels.dest(&1)))

    if missing != [] do
      raise """
      :spice tests need the NAIF kernels on disk, but #{length(missing)} are missing:
        #{Enum.join(missing, "\n  ")}
      Run `mix ecto.setup` (or `mix run -e "AstroPlayground.Kernels.fetch()"`) first.
      """
    end

    :ok
  end

  @doc "Angle in degrees between two 3-vectors."
  def angle_deg({ax, ay, az}, {bx, by, bz}) do
    dot = ax * bx + ay * by + az * bz
    na = :math.sqrt(ax * ax + ay * ay + az * az)
    nb = :math.sqrt(bx * bx + by * by + bz * bz)
    :math.acos(max(-1.0, min(1.0, dot / (na * nb)))) * 180 / :math.pi()
  end
end
