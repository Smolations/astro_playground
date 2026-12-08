defmodule AstroPlayground.Repo.Migrations.AddSpecularAndCloudsToTextures do
  use Ecto.Migration

  # Earth's remaining maps (#28 item 4): an ocean mask that drives the sun glint
  # (specular), and a cloud layer drawn on its own sphere (clouds).
  def change do
    alter table(:textures) do
      add :specular, :string
      add :clouds, :string
    end
  end
end
