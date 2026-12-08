defmodule AstroPlayground.Repo.Migrations.CreatePreferences do
  use Ecto.Migration

  # The user's saved setting overrides (#30): a single-row document. Defaults are
  # not stored here; they live in priv/preferences.defaults.json and are merged
  # in at read time, so an empty table means "all defaults".
  def change do
    create table(:preferences) do
      add :values, :map, null: false, default: %{}
      timestamps()
    end
  end
end
