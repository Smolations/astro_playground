defmodule AstroPlayground.NaifStub do
  @moduledoc """
  Fake NAIF server for `AstroPlayground.Kernels` (and the `mix astro.*` tasks
  built on it), via `Req.Test`. config/test.exs routes every Kernels request
  here, so tests never touch the network.

      NaifStub.stub(%{
        "spk/satellites/" => NaifStub.listing(~w(jup365.bsp jup380.bsp)),
        "spk/satellites/jup380.cmt" => NaifStub.cmt([501, 502], {1950, 2050}),
        "spk/satellites/jup380.bsp" => "FAKE KERNEL BYTES",
        "spk/satellites/gone.bsp" => 404
      })

  Paths are relative to the generic_kernels root. Unlisted paths get
  `default` (404 unless given).
  """

  @root_path URI.parse(AstroPlayground.Kernels.url_root()).path <> "/"

  def stub(routes, default \\ 404) do
    Req.Test.stub(AstroPlayground.Kernels, fn conn ->
      rel = String.replace_prefix(conn.request_path, @root_path, "")

      case Map.get(routes, rel, default) do
        status when is_integer(status) -> Plug.Conn.send_resp(conn, status, "")
        body when is_binary(body) -> Plug.Conn.send_resp(conn, 200, body)
      end
    end)
  end

  @doc "An Apache-style directory listing linking the given file names."
  def listing(names) do
    links = Enum.map_join(names, "\n", &~s(<a href="#{&1}">#{&1}</a>))
    "<html><body><pre>\n#{links}\n</pre></body></html>"
  end

  @doc "A minimal .cmt comment file: a coverage span plus a 'Bodies on the File' table."
  def cmt(bodies, {from_year, to_year}) do
    rows = Enum.map_join(bodies, "\n", &"   BODY#{&1}      #{&1}")

    """
    Coverage: (01-JAN-#{from_year}) to (01-JAN-#{to_year})

    Bodies on the File:

       Name         Number
    #{rows}

    """
  end
end
