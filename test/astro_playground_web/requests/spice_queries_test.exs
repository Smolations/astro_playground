defmodule AstroPlaygroundWeb.Requests.SpiceQueriesTest do
  # size_and_shape, identify_*, get_state: the small SPICE query endpoints.
  use AstroPlaygroundWeb.ConnCase
  use AstroPlayground.SpiceCase

  @epoch "2026-01-01T00:00:00"
  # str2et(@epoch), TDB seconds past J2000.
  @epoch_et 820_497_669.18392

  describe "GET /api/objects/:id/size_and_shape" do
    test "measured radii + GM (Earth)", %{conn: conn} do
      earth = object()
      body = conn |> get("/api/objects/#{earth.id}/size_and_shape") |> json_response(200) |> assert_spec("SizeAndShape")

      assert body["spice_id"] == 399
      assert body["radii_measured"] == true
      assert_in_delta body["equatorial_radius_large"], 6378.1366, 0.001
      assert_in_delta body["polar_radius"], 6356.7519, 0.001
      assert_in_delta body["mu"], 398_600.4, 0.1
    end

    test "nominal placeholder when RADII are missing (Styx)", %{conn: conn} do
      styx = object(name: "Styx", spice_id: 905, spice_name: "STYX", type: "satellite")
      body = conn |> get("/api/objects/#{styx.id}/size_and_shape") |> json_response(200) |> assert_spec("SizeAndShape")

      assert body["radii_measured"] == false
      assert body["equatorial_radius_large"] > 0
    end
  end

  describe "GET /api/identify_code/:code and /api/identify_name/:name" do
    test "code -> name", %{conn: conn} do
      body = conn |> get("/api/identify_code/606") |> json_response(200) |> assert_spec("IdentifyResponse")
      assert body["result"] == "TITAN"
    end

    test "name -> code (case-insensitive)", %{conn: conn} do
      body = conn |> get("/api/identify_name/Titan") |> json_response(200) |> assert_spec("IdentifyResponse")
      assert body["result"] == 606
    end

    test "unknown name -> null result", %{conn: conn} do
      assert %{"result" => nil} = conn |> get("/api/identify_name/NotARealBody") |> json_response(200)
    end
  end

  describe "POST /api/get_state" do
    test "returns target relative to observer, not the reverse", %{conn: conn} do
      # Earth (399) as seen from the Sun (10) in the ecliptic frame: ~1 AU away,
      # in the ecliptic plane, and on the far side from the Sun as seen from
      # Earth. Compare against the trajectory endpoint, which is independent.
      body =
        conn
        |> post_json("/api/get_state", %{date: @epoch, observer: "10", target: "399", frame: "ECLIPJ2000"})
        |> json_response(200)
        |> assert_spec("StateResponse")

      ref =
        build_conn()
        |> post_json("/api/trajectory", %{observer: "10", target: "399", start: @epoch, stop: "2026-01-02T00:00:00", steps: 2, frame: "ECLIPJ2000", close: false})
        |> json_response(200)
        |> Map.fetch!("samples")
        |> hd()

      # Same direction (to within aberration), not opposite.
      assert angle_deg({body["x"], body["y"], body["z"]}, {ref["x"], ref["y"], ref["z"]}) < 0.1
      dist_au = :math.sqrt(body["x"] ** 2 + body["y"] ** 2 + body["z"] ** 2) / 149_597_870.7
      assert_in_delta dist_au, 0.983, 0.002
      # Ecliptic frame: Earth stays within a hair of the ecliptic plane.
      assert abs(body["z"]) / 149_597_870.7 < 1.0e-4
    end

    test "frame is optional (defaults to ECLIPJ2000) and still returns a state", %{conn: conn} do
      body =
        conn
        |> post_json("/api/get_state", %{date: @epoch, observer: "10", target: "399"})
        |> json_response(200)
        |> assert_spec("StateResponse")

      assert abs(body["z"]) / 149_597_870.7 < 1.0e-4
    end

    test "date only -> the ephemeris time for that UTC", %{conn: conn} do
      body = conn |> post_json("/api/get_state", %{date: @epoch}) |> json_response(200) |> assert_spec("EtResponse")
      assert body["given"] == @epoch
      assert_in_delta body["et"], @epoch_et, 1.0e-3
    end

    test "422 JSON for a body SPICE can't resolve", %{conn: conn} do
      body =
        conn
        |> post_json("/api/get_state", %{date: @epoch, observer: "10", target: "999999"})
        |> json_response(422)
        |> assert_spec("SpiceError")

      assert body["error"] == "spice_error"
      assert body["spice_error"] =~ "SPICE("
    end
  end
end
