defmodule AstroPlayground.Fixtures do
  @moduledoc """
  Minimal DB records for tests. Attributes default to real NAIF bodies, so
  fixtures also work in `:spice` tests that hit the real kernels.
  """

  alias AstroPlayground.{Orbits, Repo, SpiceObjects, Textures}

  def object(attrs \\ %{}) do
    {:ok, obj} =
      %{name: "Earth", spice_id: 399, spice_name: "EARTH", type: "planet"}
      |> Map.merge(Map.new(attrs))
      |> SpiceObjects.create_object()

    obj
  end

  def barycenter(attrs \\ %{}) do
    object(Map.merge(%{name: "Earth Barycenter", spice_id: 3, spice_name: "EARTH BARYCENTER", type: "barycenter"}, Map.new(attrs)))
  end

  @doc "An orbit edge: `orbiting` orbits `barycenter`."
  def orbit(barycenter, orbiting) do
    # Orbit.changeset casts nothing, so set the foreign keys directly.
    Repo.insert!(%Orbits.Orbit{barycenter_id: barycenter.id, orbiting_id: orbiting.id})
  end

  def texture(object, attrs \\ %{}) do
    {:ok, tex} =
      %{map: "earth_2k_color.jpg", fidelity: "real", source: "Solar System Scope", license: "CC BY 4.0", spice_object_id: object.id}
      |> Map.merge(Map.new(attrs))
      |> Textures.create_texture()

    tex
  end
end
