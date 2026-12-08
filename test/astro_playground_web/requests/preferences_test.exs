defmodule AstroPlaygroundWeb.Requests.PreferencesTest do
  use AstroPlaygroundWeb.ConnCase, async: true

  alias AstroPlayground.Preferences

  defp put_values(conn, values), do: send_json(conn, :put, "/api/preferences", %{values: values})

  describe "GET /api/preferences" do
    test "with nothing saved, returns the committed defaults", %{conn: conn} do
      body = conn |> get("/api/preferences") |> json_response(200)
      assert_spec(body, "Preferences")

      assert body["saved"] == %{}
      assert body["values"] == Preferences.defaults()
      assert body["values"]["time_scale"] == 1
      assert %{"type" => "number", "min" => 0, "max" => 1, "label" => _} = body["schema"]["sun_compression"]
    end
  end

  describe "PUT /api/preferences" do
    test "saves a partial change and keeps other saved values", %{conn: conn} do
      put_values(conn, %{"sun_compression" => 0.4}) |> json_response(200)
      body = put_values(conn, %{"time_scale" => 2.5}) |> json_response(200)
      assert_spec(body, "Preferences")

      assert body["saved"] == %{"sun_compression" => 0.4, "time_scale" => 2.5}
      assert body["values"]["sun_compression"] == 0.4
      assert body["values"]["time_scale"] == 2.5
      assert body["values"]["moonlight_gain"] == Preferences.defaults()["moonlight_gain"]

      # It persists: a fresh GET sees it.
      assert get(conn, "/api/preferences") |> json_response(200) |> Map.fetch!("saved") == body["saved"]
    end

    test "rejects unknown settings and out-of-range or mistyped values, saving nothing", %{conn: conn} do
      body =
        put_values(conn, %{"sun_compression" => 0.4, "time_scale" => 99_999, "moonlight_gain" => "bright", "nope" => 1})
        |> json_response(422)

      assert_spec(body, "ChangesetErrors")
      assert body["errors"] == %{
               "time_scale" => ["must be between 0.1 and 10000"],
               "moonlight_gain" => ["must be a number between 0 and 1"],
               "nope" => ["is not a known setting"]
             }

      # All-or-nothing: the valid sun_compression wasn't saved either.
      assert get(conn, "/api/preferences") |> json_response(200) |> Map.fetch!("saved") == %{}
    end

    test "a choice setting takes only one of its options", %{conn: conn} do
      body = put_values(conn, %{"lod_max_tier" => "huge"}) |> json_response(422)
      assert body["errors"] == %{"lod_max_tier" => ["must be one of far, mid, near"]}

      body = put_values(conn, %{"lod_max_tier" => "mid"}) |> json_response(200)
      assert body["values"]["lod_max_tier"] == "mid"
    end

    test "422 without a values object", %{conn: conn} do
      body = send_json(conn, :put, "/api/preferences", %{sun_compression: 0.4}) |> json_response(422)
      assert body["errors"] == %{"values" => ["must be an object of setting => value"]}
    end
  end

  describe "DELETE /api/preferences" do
    test "forgets every override", %{conn: conn} do
      put_values(conn, %{"sun_compression" => 0.4}) |> json_response(200)
      body = conn |> delete("/api/preferences") |> json_response(200)
      assert_spec(body, "Preferences")
      assert body["saved"] == %{}
      assert body["values"] == Preferences.defaults()
    end
  end

  test "an override for a setting that's no longer declared is ignored" do
    {:ok, _} = Preferences.put(%{"time_scale" => 3})

    AstroPlayground.Repo.update_all(AstroPlayground.Preferences.Preference,
      set: [values: %{"time_scale" => 3, "retired_setting" => true}]
    )

    assert Preferences.saved() == %{"time_scale" => 3}
    refute Map.has_key?(Preferences.values(), "retired_setting")
  end

  test "every declared default is valid for its own setting" do
    for {key, spec} <- Preferences.schema() do
      assert spec["label"], "#{key} has no label"
      assert {:ok, _} = Preferences.put(%{key => spec["default"]}), "#{key}'s default fails its own validation"
    end
  end
end
