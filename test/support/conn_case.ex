defmodule AstroPlaygroundWeb.ConnCase do
  @moduledoc """
  Case template for **request specs**: tests that send real HTTP requests
  through the full endpoint (plugs, router pipelines, controller) and assert on
  what a client actually receives: status, headers, decoded JSON.

  Conventions:

    * Use literal paths (`get(conn, "/api/objects?type=planet")`). Route helpers
      are deliberately not imported, so a changed route breaks its spec.
    * Never call controller functions directly.
    * Check JSON responses against the OpenAPI spec with `assert_spec/2`, so
      the docs at `/api/docs` can't drift from real responses.

  Each test runs in a DB sandbox transaction that is rolled back afterwards.
  """

  use ExUnit.CaseTemplate

  using do
    quote do
      import Plug.Conn
      import Phoenix.ConnTest
      import AstroPlaygroundWeb.ConnCase
      import AstroPlayground.Fixtures

      @endpoint AstroPlaygroundWeb.Endpoint
    end
  end

  setup tags do
    pid = Ecto.Adapters.SQL.Sandbox.start_owner!(AstroPlayground.Repo, shared: not tags[:async])
    on_exit(fn -> Ecto.Adapters.SQL.Sandbox.stop_owner(pid) end)

    conn =
      Phoenix.ConnTest.build_conn()
      |> Plug.Conn.put_req_header("accept", "application/json")

    {:ok, conn: conn}
  end

  @doc """
  Assert `value` (a decoded JSON response) conforms to the OpenAPI schema with
  the given title (e.g. "ObjectsResponse"), as served at /api/openapi.
  Returns `value` so it can be piped.
  """
  def assert_spec(value, schema_title) do
    OpenApiSpex.TestAssertions.assert_schema(value, schema_title, AstroPlaygroundWeb.ApiSpec.spec())
    value
  end

  @doc "POST a JSON body to `path` (sets the content type)."
  def post_json(conn, path, body), do: send_json(conn, :post, path, body)

  @doc "Send a request with a JSON body (POST, PUT, PATCH...)."
  def send_json(conn, method, path, body) do
    conn
    |> Plug.Conn.put_req_header("content-type", "application/json")
    |> Phoenix.ConnTest.dispatch(AstroPlaygroundWeb.Endpoint, method, path, Jason.encode!(body))
  end
end
