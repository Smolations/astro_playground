defmodule AstroPlayground.Spicey do
  @cmd "python3"
  @script_path "priv/scripts/"

  # Exit status the JSON CLI scripts use when SPICE couldn't compute the answer
  # (unknown body, no ephemeris coverage, missing kernel data); stdout then
  # holds a JSON error. See priv/scripts/modules/cli.py.
  @spice_error_exit 3

  @doc """
  State vector of `target` relative to `observer` at `date` (UTC).

  Returns `{:ok, %{"x", "y", "z", "dx", "dy", "dz"}}` (km, km/s),
  `{:error, :spice_error, map}`, or `{:error, :failed, exit_status}`.
  """
  def get_state(date, observer, target, frame \\ "ECLIPJ2000") do
    run_json("get_state.py", [date, to_string(observer), to_string(target), "--frame", frame])
  end

  def orbital_elements(date) do
    sys_cmd "orbital_elements", [date]
  end

  def size_and_shape(id) do
    # Clean invocation (stderr separate) so stdout is pure JSON.
    System.cmd(@cmd, [@script_path <> "size_and_shape.py", to_string(id)])
  end

  # orientation.py's exit status when the body has no orientation model in the
  # loaded kernels (no PCK rotation constants / PM) -- e.g. Nereid.
  @orientation_no_data_exit 3

  @doc """
  Real body orientation (spin axis, prime meridian, rotation rate) in the given
  frame. stderr is kept separate so stdout is clean JSON.

  Returns:

    * `{:ok, map}` -- the decoded orientation
    * `{:error, :no_orientation_data, map}` -- the body has no orientation data
      in the loaded kernels; `map` is the script's structured error
      (`error`, `message`, `body`, `spice_error`)
    * `{:error, :spice_failed, exit_status}` -- any other script failure
  """
  def orientation(id, date \\ "2026-01-01T00:00:00", frame \\ "ECLIPJ2000") do
    args = [@script_path <> "orientation.py", to_string(id), "--date", date, "--frame", frame]

    case System.cmd(@cmd, args) do
      {out, 0} -> {:ok, Jason.decode!(out)}
      {out, @orientation_no_data_exit} -> {:error, :no_orientation_data, Jason.decode!(out)}
      {_out, status} -> {:error, :spice_failed, status}
    end
  end

  @doc "UTC date -> ephemeris time. `{:ok, %{\"et\" => float}}` or an error tuple, as get_state/4."
  def str2et(date) do
    run_json("str2et.py", [date])
  end

  @doc """
  Samples the trajectory of `target` relative to `observer` (a barycenter, for
  physically correct orbits) over [start, stop]. Returns `{:ok, map}`,
  `{:error, :spice_error, map}` (e.g. no ephemeris coverage), or
  `{:error, :failed, exit_status}`. `clamp` trims the window to the loaded
  kernels' coverage instead of failing (the response's `clamped` says so).
  """
  def trajectory(observer, target, start, stop, steps \\ 200, frame \\ "J2000", close \\ false, clamp \\ false) do
    args = [
      to_string(observer),
      to_string(target),
      start,
      stop,
      "--steps",
      to_string(steps),
      "--frame",
      frame
    ]

    flags = if(close, do: ["--close"], else: []) ++ if(clamp, do: ["--clamp"], else: [])
    run_json("trajectory.py", args ++ flags)
  end

  def code_from_name(name) do
    {result, 0} = sys_cmd "code_from_name", [name]
    cond do
      Regex.match?(~r/^ERROR/, result) ->
        nil
      true ->
        {id, _} = Integer.parse(String.trim(result))
        id
    end
  end

  def name_from_code(code) do
    {result, 0} = sys_cmd "name_from_code", [code]
    if Regex.match?(~r/^ERROR/, result), do: nil, else: String.trim(result)
  end


  # Run a JSON CLI script (stderr kept separate so stdout is pure JSON).
  defp run_json(script, args) do
    case System.cmd(@cmd, [@script_path <> script | args]) do
      {out, 0} -> {:ok, Jason.decode!(out)}
      {out, @spice_error_exit} -> {:error, :spice_error, Jason.decode!(out)}
      {_out, status} -> {:error, :failed, status}
    end
  end

  defp sys_cmd(script_name, params) do
    System.cmd(@cmd,
      [@script_path <> script_name <> ".py" | params],
      stderr_to_stdout: true
    )
  end
end
