defmodule AstroPlayground.Orbits.Orbit do
  use Ecto.Schema
  import Ecto.Changeset
  alias AstroPlayground.SpiceObjects.SpiceObject


  schema "orbits" do
    belongs_to :barycenter, SpiceObject, foreign_key: :barycenter_id
    belongs_to :orbiting, SpiceObject, foreign_key: :orbiting_id

    timestamps()
  end

  @doc false
  def changeset(orbit, attrs) do
    # attrs used to be ignored entirely, so Orbits.create_orbit/1 could never
    # set the edge it was asked to create (#33).
    orbit
    |> cast(attrs, [:barycenter_id, :orbiting_id])
    |> validate_required([:barycenter_id, :orbiting_id])
    |> foreign_key_constraint(:barycenter_id)
    |> foreign_key_constraint(:orbiting_id)
    |> unique_constraint([:barycenter_id, :orbiting_id])
  end
end
