defmodule AstroPlayground.Repo.Migrations.AddRingsToTextures do
  use Ecto.Migration

  # A ring system's radial profile (Saturn): colour plus transparency along
  # the radius, drawn on a flat annulus in the planet's equatorial plane.
  def change do
    alter table(:textures) do
      add :rings, :string
    end
  end
end
