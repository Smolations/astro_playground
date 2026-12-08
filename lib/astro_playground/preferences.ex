defmodule AstroPlayground.Preferences do
  @moduledoc """
  App settings (#30). The committed `priv/preferences.defaults.json` declares
  every setting: its default, type, range and dialog label. The database holds
  only the user's overrides (a single row). Reads merge the two, so:

    * a fresh clone or `mix ecto.reset` (an empty table) yields the defaults;
    * changing a default in the file reaches everyone who hasn't overridden it;
    * a saved override for a setting that no longer exists is ignored.

  There are no user accounts: this is one set of preferences for the app.
  """
  import Ecto.Query, warn: false

  alias AstroPlayground.Repo
  alias AstroPlayground.Preferences.Preference

  @row_id 1

  @doc "Path to the committed defaults file (overridable for tests)."
  def defaults_path do
    Application.get_env(:astro_playground, :preferences_defaults) ||
      Application.app_dir(:astro_playground, "priv/preferences.defaults.json")
  end

  @doc "The settings declared in the defaults file: key => spec map."
  def schema do
    defaults_path() |> File.read!() |> Jason.decode!() |> Map.fetch!("settings")
  end

  @doc "key => default value."
  def defaults, do: Map.new(schema(), fn {k, spec} -> {k, spec["default"]} end)

  @doc "The user's saved overrides, limited to settings that still exist."
  def saved do
    known = schema()

    case Repo.get(Preference, @row_id) do
      nil -> %{}
      %Preference{values: values} -> Map.take(values, Map.keys(known))
    end
  end

  @doc "Effective values: defaults with the saved overrides on top."
  def values, do: Map.merge(defaults(), saved())

  @doc """
  Save overrides for the given settings (a partial map; other saved values are
  kept). Every key must be a declared setting and every value valid for it, or
  nothing is saved. Returns `{:ok, values}` or `{:error, %{key => [message]}}`.
  """
  def put(changes) when is_map(changes) do
    known = schema()

    errors =
      for {key, value} <- changes, msg = invalid(known[key], value), into: %{} do
        {key, [msg]}
      end

    if errors == %{} do
      merged = Map.merge(saved(), changes)
      now = NaiveDateTime.utc_now() |> NaiveDateTime.truncate(:second)

      Repo.insert!(
        %Preference{id: @row_id, values: merged, inserted_at: now, updated_at: now},
        on_conflict: [set: [values: merged, updated_at: now]],
        conflict_target: :id
      )

      {:ok, values()}
    else
      {:error, errors}
    end
  end

  @doc "Forget every saved override (back to the defaults file)."
  def reset do
    Repo.delete_all(Preference)
    :ok
  end

  defp invalid(nil, _value), do: "is not a known setting"

  defp invalid(%{"type" => "number"} = spec, value) when is_number(value) do
    if value < spec["min"] or value > spec["max"],
      do: "must be between #{spec["min"]} and #{spec["max"]}"
  end

  defp invalid(%{"type" => "number"} = spec, _value),
    do: "must be a number between #{spec["min"]} and #{spec["max"]}"

  defp invalid(%{"type" => "boolean"}, value) when is_boolean(value), do: nil
  defp invalid(%{"type" => "boolean"}, _value), do: "must be true or false"
  defp invalid(%{"type" => "choice", "options" => options}, value) do
    if value not in options, do: "must be one of #{Enum.join(options, ", ")}"
  end

  defp invalid(%{"type" => type}, _value), do: "has an unsupported type #{inspect(type)}"
end
