defmodule AstroPlaygroundWeb.SpiceyController do
  use AstroPlaygroundWeb, :controller
  use OpenApiSpex.ControllerSpecs
  alias AstroPlayground.Spicey
  alias AstroPlayground.SpiceObjects
  alias AstroPlaygroundWeb.Schemas

  action_fallback AstroPlaygroundWeb.FallbackController

  tags ["SPICE"]

  operation :show,
    summary: "Get a state vector",
    description: "Position + velocity of `target` relative to `observer` at one instant (aberration-corrected, LT+S). `frame` defaults to ECLIPJ2000. Sending only `date` instead returns the ephemeris time (ET) for that UTC.",
    request_body: {"State query", "application/json", Schemas.GetStateRequest},
    responses: [
      ok: {"State vector, or {given, et} for a date-only query", "application/json",
           %OpenApiSpex.Schema{oneOf: [Schemas.StateResponse, Schemas.EtResponse]}},
      unprocessable_entity: {"SPICE couldn't compute it (unknown body, no coverage)", "application/json", Schemas.SpiceError}
    ]

  def show(conn, %{"date" => date, "target" => target, "observer" => observer} = params) do
    frame = Map.get(params, "frame", "ECLIPJ2000")
    respond(conn, Spicey.get_state(date, observer, target, frame), & &1)
  end

  def show(conn, %{"date" => date}) do
    respond(conn, Spicey.str2et(date), &%{given: date, et: &1["et"]})
  end

  operation :identify_code,
    summary: "Name for a NAIF code",
    parameters: [code: [in: :path, description: "NAIF SPICE id", type: :integer, required: true, example: 606]],
    responses: [ok: {"Result", "application/json", Schemas.IdentifyResponse}]

  def identify_code(conn, %{"code" => code}) do
    result = Spicey.name_from_code(code)
    render conn, "result.json", %{query: code, result: result}
  end

  operation :identify_name,
    summary: "NAIF code for a name",
    parameters: [name: [in: :path, description: "Body name", type: :string, required: true, example: "Titan"]],
    responses: [ok: {"Result", "application/json", Schemas.IdentifyResponse}]

  def identify_name(conn, %{"name" => name}) do
    result = Spicey.code_from_name(name)
    render conn, "result.json", %{query: name, result: result}
  end

  operation :get_size_and_shape,
    summary: "Radii + mu for a body",
    parameters: [spice_object_id: [in: :path, description: "Database id", type: :integer, required: true, example: 37]],
    responses: [ok: {"Size and shape", "application/json", Schemas.SizeAndShape}]

  def get_size_and_shape(conn, %{"spice_object_id" => spice_object_id}) do
    object = SpiceObjects.get_object!(spice_object_id)
    {result, 0} = Spicey.size_and_shape(object.spice_id)
    data = Jason.decode!(result)
    json(conn, Map.put(data, "spice_id", object.spice_id))
  end

  operation :get_orientation,
    summary: "Body orientation",
    description: "Spin axis / prime meridian / rotation at the default epoch, in ECLIPJ2000. Bodies with no orientation model in the loaded kernels (no PCK rotation constants, e.g. Nereid and most irregular moons) return 404 with an `OrientationError` body.",
    parameters: [spice_object_id: [in: :path, description: "Database id", type: :integer, required: true, example: 37]],
    responses: [
      ok: {"Orientation", "application/json", Schemas.Orientation},
      not_found: {"No orientation data for this body", "application/json", Schemas.OrientationError},
      internal_server_error: {"SPICE orientation lookup failed", "application/json", Schemas.OrientationError}
    ]

  def get_orientation(conn, %{"spice_object_id" => spice_object_id}) do
    object = SpiceObjects.get_object!(spice_object_id)

    case Spicey.orientation(object.spice_id) do
      {:ok, data} ->
        json(conn, data)

      {:error, :no_orientation_data, error} ->
        conn
        |> put_status(:not_found)
        |> json(Map.put(error, "spice_id", object.spice_id))

      {:error, :spice_failed, status} ->
        conn
        |> put_status(:internal_server_error)
        |> json(%{
          error: "orientation_failed",
          message: "SPICE orientation lookup failed (exit status #{status})",
          spice_id: object.spice_id
        })
    end
  end

  operation :trajectory,
    summary: "Sample a trajectory",
    description: "Stream a body's path relative to an observer over a time window. Use a barycenter as observer for physically correct orbits.",
    request_body: {"Trajectory window", "application/json", Schemas.TrajectoryRequest},
    responses: [
      ok: {"Trajectory samples", "application/json", Schemas.TrajectoryResponse},
      unprocessable_entity: {"SPICE couldn't compute it (unknown body, no ephemeris coverage for the window)", "application/json", Schemas.SpiceError}
    ]

  def trajectory(conn, %{"observer" => observer, "target" => target, "start" => start, "stop" => stop} = params) do
    steps = Map.get(params, "steps", 200)
    # Default to the ecliptic plane (ECLIPJ2000) so orbit inclinations are
    # expressed relative to the ecliptic, the natural reference for a
    # solar-system view. SPICE performs the frame rotation internally.
    frame = Map.get(params, "frame", "ECLIPJ2000")
    # Trim to exactly one revolution by default so orbit paths are clean loops.
    close = Map.get(params, "close", true)
    # Trim the window to the kernels' coverage instead of failing (opt-in).
    clamp = Map.get(params, "clamp", false) == true
    respond(conn, Spicey.trajectory(observer, target, start, stop, steps, frame, close, clamp), & &1)
  end

  # Map a Spicey result to a response: 200 with `shape.(data)`, 422 with the
  # SPICE error (bad input, which the client can fix), or a JSON 500.
  defp respond(conn, {:ok, data}, shape), do: json(conn, shape.(data))

  defp respond(conn, {:error, :spice_error, error}, _shape) do
    conn |> put_status(:unprocessable_entity) |> json(error)
  end

  defp respond(conn, {:error, :failed, status}, _shape) do
    conn
    |> put_status(:internal_server_error)
    |> json(%{error: "spice_failed", message: "SPICE script failed (exit status #{status})"})
  end
end
