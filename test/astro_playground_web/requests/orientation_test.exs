defmodule AstroPlaygroundWeb.Requests.OrientationTest do
  use AstroPlaygroundWeb.ConnCase
  use AstroPlayground.SpiceCase

  describe "GET /api/objects/:id/orientation" do
    test "returns the real IAU orientation for a body with PCK data (Earth)", %{conn: conn} do
      earth = object()

      body = conn |> get("/api/objects/#{earth.id}/orientation") |> json_response(200) |> assert_spec("Orientation")

      assert body["body"] == 399
      assert body["frame"] == "ECLIPJ2000"
      assert_in_delta body["obliquity_to_frame_deg"], 23.44, 0.01
      assert_in_delta body["rotation_deg_per_day"], 360.9856, 0.001
      # Rotational phase + its epoch: what the system view phases spin from.
      assert is_number(body["et"])
      %{"x" => px, "y" => py, "z" => pz} = body["prime_meridian"]
      %{"x" => nx, "y" => ny, "z" => nz} = body["pole"]
      assert_in_delta angle_deg({px, py, pz}, {nx, ny, nz}), 90.0, 1.0e-6
    end

    test "a retrograde rotator reports a negative rate (Venus)", %{conn: conn} do
      venus = object(name: "Venus", spice_id: 299, spice_name: "VENUS")
      body = conn |> get("/api/objects/#{venus.id}/orientation") |> json_response(200)
      assert body["rotation_deg_per_day"] < 0
    end

    test "404 JSON for a body without orientation data (Nereid)", %{conn: conn} do
      nereid = object(name: "Nereid", spice_id: 802, spice_name: "NEREID", type: "satellite")

      body = conn |> get("/api/objects/#{nereid.id}/orientation") |> json_response(404) |> assert_spec("OrientationError")

      assert body["error"] == "no_orientation_data"
      assert body["spice_id"] == 802
      assert body["spice_error"] =~ "SPICE("
    end
  end
end
