defmodule AstroPlaygroundWeb.PreferenceController do
  @moduledoc """
  App settings (#30): the effective values, the user's saved overrides, and the
  schema the Settings dialog is built from. See `AstroPlayground.Preferences`.
  """
  use AstroPlaygroundWeb, :controller
  use OpenApiSpex.ControllerSpecs

  alias AstroPlayground.Preferences
  alias AstroPlaygroundWeb.Schemas

  tags ["Preferences"]

  operation :show,
    summary: "App settings",
    description:
      "Effective values (the defaults from priv/preferences.defaults.json with saved overrides on top), the saved overrides alone, and each setting's schema.",
    responses: [ok: {"Preferences", "application/json", Schemas.Preferences}]

  def show(conn, _params), do: json(conn, body())

  operation :update,
    summary: "Save settings",
    description:
      "Saves overrides for the given settings; others are left as they were. All-or-nothing: an unknown key or invalid value saves nothing.",
    request_body: {"Settings to change", "application/json", Schemas.PreferencesUpdate},
    responses: [
      ok: {"Preferences after the change", "application/json", Schemas.Preferences},
      unprocessable_entity: {"Unknown or invalid settings", "application/json", Schemas.ChangesetErrors}
    ]

  def update(conn, %{"values" => changes}) when is_map(changes) do
    case Preferences.put(changes) do
      {:ok, _values} -> json(conn, body())
      {:error, errors} -> conn |> put_status(:unprocessable_entity) |> json(%{errors: errors})
    end
  end

  def update(conn, _params) do
    conn
    |> put_status(:unprocessable_entity)
    |> json(%{errors: %{values: ["must be an object of setting => value"]}})
  end

  operation :delete,
    summary: "Reset settings to defaults",
    description: "Forgets every saved override.",
    responses: [ok: {"Preferences (all defaults)", "application/json", Schemas.Preferences}]

  def delete(conn, _params) do
    :ok = Preferences.reset()
    json(conn, body())
  end

  defp body do
    %{values: Preferences.values(), saved: Preferences.saved(), schema: Preferences.schema()}
  end
end
