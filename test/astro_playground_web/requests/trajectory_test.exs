defmodule AstroPlaygroundWeb.Requests.TrajectoryTest do
  # POST /api/trajectory, checked against known orbital truths. The reference
  # frame is ECLIPJ2000, so inclinations come out relative to the ecliptic with
  # no manual rotation. That is the property the whole system view rests on.
  use AstroPlaygroundWeb.ConnCase
  use AstroPlayground.SpiceCase

  defp samples(conn, observer, target, stop \\ "2026-01-11T00:00:00", steps \\ 20) do
    conn
    |> post_json("/api/trajectory", %{
      observer: observer,
      target: target,
      start: "2026-01-01T00:00:00",
      stop: stop,
      steps: steps,
      frame: "ECLIPJ2000",
      close: false
    })
    |> json_response(200)
    |> assert_spec("TrajectoryResponse")
  end

  # Orbit inclination (deg) to the ecliptic from one state vector: the angle
  # between the angular-momentum vector r x v and the ecliptic normal (+Z).
  defp inclination(%{"x" => x, "y" => y, "z" => z, "vx" => vx, "vy" => vy, "vz" => vz}) do
    h = {y * vz - z * vy, z * vx - x * vz, x * vy - y * vx}
    angle_deg(h, {0.0, 0.0, 1.0})
  end

  test "returns the requested number of contiguous samples", %{conn: conn} do
    body = samples(conn, "0", "1")
    assert body["count"] == 20
    assert length(body["samples"]) == 20
    ets = Enum.map(body["samples"], & &1["et"])
    assert ets == Enum.sort(ets)
  end

  test "Mercury is inclined 7.00° to the ecliptic", %{conn: conn} do
    body = samples(conn, "0", "1")
    assert_in_delta inclination(hd(body["samples"])), 7.00, 0.02
  end

  test "the Moon's orbit is inclined about 5.1° to the ecliptic", %{conn: conn} do
    # Osculating inclination wobbles about 5.14° ± 0.15° over months.
    body = samples(conn, "3", "301")
    assert_in_delta inclination(hd(body["samples"])), 5.15, 0.2
  end

  test "close: true trims to about one revolution (the Moon, ~27.3 days)", %{conn: conn} do
    # Contract: the window must be between one and two revolutions long. The
    # return is searched for in the window's second half, so a window longer
    # than two periods finds the second return instead.
    body =
      conn
      |> post_json("/api/trajectory", %{observer: "3", target: "301", start: "2026-01-01T00:00:00", stop: "2026-02-10T00:00:00", steps: 400, frame: "ECLIPJ2000"})
      |> json_response(200)

    span_days = (List.last(body["samples"])["et"] - hd(body["samples"])["et"]) / 86_400
    assert_in_delta span_days, 27.32, 0.5
  end

  describe "clamp: true" do
    # Coverage edges from spkcov: de432s starts 1949-12-14 (Mercury
    # barycenter), plu060 reaches back to 1800-01-01 (Pluto).
    defp window(conn, target, start, stop, extra) do
      post_json(conn, "/api/trajectory", Map.merge(%{observer: "0", target: target, start: start, stop: stop, steps: 50, frame: "ECLIPJ2000", close: false}, extra))
    end

    defp year(et), do: 2000 + et / (365.25 * 86_400)

    test "trims a window reaching past a kernel's start, and says so", %{conn: conn} do
      body = window(conn, "1", "1900-01-01T00:00:00", "2026-01-01T00:00:00", %{clamp: true}) |> json_response(200) |> assert_spec("TrajectoryResponse")
      assert body["clamped"] == true
      assert body["count"] == 50
      # 1949-12-14 is year 1949.95; the bisection lands within a minute.
      assert_in_delta year(hd(body["samples"])["et"]), 1949.95, 0.01
      assert_in_delta year(List.last(body["samples"])["et"]), 2026.0, 0.01
    end

    test "the same window without clamp is a 422", %{conn: conn} do
      window(conn, "1", "1900-01-01T00:00:00", "2026-01-01T00:00:00", %{}) |> json_response(422) |> assert_spec("SpiceError")
    end

    test "coverage follows the body: Pluto reaches back to 1800", %{conn: conn} do
      body = window(conn, "999", "1700-01-01T00:00:00", "2026-01-01T00:00:00", %{clamp: true}) |> json_response(200)
      assert body["clamped"] == true
      assert_in_delta year(hd(body["samples"])["et"]), 1800.0, 0.01
    end

    test "a covered window is untouched", %{conn: conn} do
      body = window(conn, "1", "2026-01-01T00:00:00", "2026-01-11T00:00:00", %{clamp: true}) |> json_response(200)
      assert body["clamped"] == false
      assert body["samples"] == samples(conn, "0", "1", "2026-01-11T00:00:00", 50)["samples"]
    end

    test "no coverage at all is still a 422", %{conn: conn} do
      window(conn, "1", "1700-01-01T00:00:00", "1800-01-01T00:00:00", %{clamp: true}) |> json_response(422) |> assert_spec("SpiceError")
    end
  end

  test "422 JSON (not a 500) for a body with no ephemeris coverage", %{conn: conn} do
    body =
      conn
      |> post_json("/api/trajectory", %{observer: "0", target: "999999", start: "2026-01-01T00:00:00", stop: "2026-01-02T00:00:00", steps: 2})
      |> json_response(422)
      |> assert_spec("SpiceError")

    assert body["error"] == "spice_error"
    assert body["spice_error"] =~ "SPICE("
  end
end
