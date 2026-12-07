defmodule AstroPlaygroundWeb.Requests.AppTest do
  # The non-resource endpoints: the SPA shell, the home manifest, and the API docs.
  use AstroPlaygroundWeb.ConnCase, async: true

  describe "SPA shell" do
    test "GET / serves the React mount point", %{conn: conn} do
      html = conn |> put_req_header("accept", "text/html") |> get("/") |> html_response(200)
      assert html =~ ~s(id="react-app")
    end

    test "client-side routes (deep links) serve the same shell", %{conn: conn} do
      html = conn |> put_req_header("accept", "text/html") |> get("/barycenters/4") |> html_response(200)
      assert html =~ ~s(id="react-app")
    end
  end

  describe "GET /api/home_manifest" do
    test "serves the committed render manifest, matching its schema", %{conn: conn} do
      body = conn |> get("/api/home_manifest") |> json_response(200) |> assert_spec("HomeManifest")
      on_disk = Path.join(:code.priv_dir(:astro_playground), "render_manifest.json") |> File.read!() |> Jason.decode!()
      assert body == on_disk
    end
  end

  describe "API docs" do
    test "GET /api/openapi serves the OpenAPI 3 spec with every documented path", %{conn: conn} do
      spec = conn |> get("/api/openapi") |> json_response(200)
      assert spec["openapi"] =~ ~r/^3\./

      for path <- ~w(/api/objects /api/objects/{id} /api/objects/{spice_object_id}/orientation
                     /api/objects/{spice_object_id}/size_and_shape /api/objects/{spice_object_id}/orbiting
                     /api/trajectory /api/get_state /api/home_manifest /api/textures /api/textures/{id}) do
        assert Map.has_key?(spec["paths"], path), "spec is missing #{path}"
      end
    end

    test "GET /api/docs serves SwaggerUI", %{conn: conn} do
      html = conn |> put_req_header("accept", "text/html") |> get("/api/docs") |> html_response(200)
      assert html =~ "swagger"
    end
  end
end
