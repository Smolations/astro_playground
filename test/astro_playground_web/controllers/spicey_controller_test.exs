defmodule AstroPlaygroundWeb.SpiceyControllerTest do
  # Integration test: these hit the real Python/SPICE scripts, so the NAIF
  # kernels must be on disk (run `mix ecto.setup` once). Run inside the app
  # container:
  #
  #   docker compose exec -e MIX_ENV=test app mix test test/astro_playground_web/controllers/spicey_controller_test.exs
  use AstroPlaygroundWeb.ConnCase

  alias AstroPlayground.SpiceObjects

  defp object(attrs) do
    {:ok, obj} = SpiceObjects.create_object(attrs)
    obj
  end

  setup %{conn: conn} do
    {:ok, conn: put_req_header(conn, "accept", "application/json")}
  end

  describe "GET /api/objects/:id/orientation" do
    test "returns the real orientation for a body with PCK data (Earth)", %{conn: conn} do
      earth = object(%{name: "Earth", spice_id: 399, spice_name: "EARTH", type: "planet"})

      body = conn |> get("/api/objects/#{earth.id}/orientation") |> json_response(200)

      assert body["body"] == 399
      assert_in_delta body["obliquity_to_frame_deg"], 23.44, 0.01
      assert_in_delta body["rotation_deg_per_day"], 360.9856, 0.001
      # Rotational phase + its epoch are what the system view phases spin from.
      assert %{"x" => _, "y" => _, "z" => _} = body["prime_meridian"]
      assert is_number(body["et"])
    end

    test "returns 404 JSON for a body without orientation data (Nereid)", %{conn: conn} do
      nereid = object(%{name: "Nereid", spice_id: 802, spice_name: "NEREID", type: "satellite"})

      body = conn |> get("/api/objects/#{nereid.id}/orientation") |> json_response(404)

      assert body["error"] == "no_orientation_data"
      assert body["spice_id"] == 802
      assert body["spice_error"] =~ "SPICE("
    end
  end
end
