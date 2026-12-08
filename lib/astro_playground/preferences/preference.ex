defmodule AstroPlayground.Preferences.Preference do
  @moduledoc """
  The saved preference overrides: one row (id 1) holding a JSON map of
  setting key => value. See `AstroPlayground.Preferences`.
  """
  use Ecto.Schema

  schema "preferences" do
    field :values, :map, default: %{}
    timestamps()
  end
end
