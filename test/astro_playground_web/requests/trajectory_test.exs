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
