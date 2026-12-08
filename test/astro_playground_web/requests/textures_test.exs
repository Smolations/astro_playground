defmodule AstroPlaygroundWeb.Requests.TexturesTest do
  use AstroPlaygroundWeb.ConnCase, async: true

  setup do
    earth = object()
    tex = texture(earth, emissive: "earth_nightmap_2k.jpg", specular: "earth_specular_2k.png", clouds: "earth_clouds_2k.jpg")
    %{earth: earth, tex: tex}
  end

  describe "GET /api/objects/:id/textures" do
    test "lists a body's textures with provenance", %{conn: conn, earth: earth} do
      body = conn |> get("/api/objects/#{earth.id}/textures") |> json_response(200) |> assert_spec("TexturesResponse")

      assert [tex] = body["data"]
      assert tex["spice_object_id"] == earth.id
      assert tex["map"] == "earth_2k_color.jpg"
      assert tex["emissive"] == "earth_nightmap_2k.jpg"
      assert tex["specular"] == "earth_specular_2k.png"
      assert tex["clouds"] == "earth_clouds_2k.jpg"
      assert %{"fidelity" => "real", "source" => "Solar System Scope", "license" => "CC BY 4.0"} = tex
    end
  end

  describe "rings" do
    test "a ring profile round-trips through the API", %{conn: conn} do
      saturn = object(name: "Saturn", spice_id: 699, spice_name: "Saturn")
      texture(saturn, map: "saturn_2k_color.jpg", rings: "saturn_rings_2k.png")
      body = conn |> get("/api/objects/#{saturn.id}/textures") |> json_response(200) |> assert_spec("TexturesResponse")
      assert [%{"rings" => "saturn_rings_2k.png"}] = body["data"]
    end
  end

  describe "/api/textures CRUD" do
    test "GET lists all textures", %{conn: conn} do
      assert %{"data" => [%{"map" => "earth_2k_color.jpg"}]} =
               conn |> get("/api/textures") |> json_response(200) |> assert_spec("TexturesResponse")
    end

    test "GET /:id shows one", %{conn: conn, tex: tex} do
      assert %{"data" => %{"id" => id}} =
               conn |> get("/api/textures/#{tex.id}") |> json_response(200) |> assert_spec("TextureResponse")
      assert id == tex.id
    end

    test "POST creates (201 + location) and validates map + body are required", %{conn: conn, earth: earth} do
      created = post_json(conn, "/api/textures", %{texture: %{map: "mars_2k_color.jpg", fidelity: "partial", spice_object_id: earth.id}})
      assert %{"data" => %{"id" => id, "map" => "mars_2k_color.jpg", "fidelity" => "partial"}} = json_response(created, 201) |> assert_spec("TextureResponse")
      assert get_resp_header(created, "location") == ["/api/textures/#{id}"]

      invalid = post_json(build_conn(), "/api/textures", %{texture: %{source: "nowhere"}})
      assert %{"errors" => %{"map" => ["can't be blank"], "spice_object_id" => ["can't be blank"]}} =
               json_response(invalid, 422) |> assert_spec("ChangesetErrors")

      orphan = post_json(build_conn(), "/api/textures", %{texture: %{map: "x.jpg", spice_object_id: 999_999}})
      assert %{"errors" => %{"spice_object_id" => ["does not exist"]}} = json_response(orphan, 422)
    end

    test "PUT updates", %{conn: conn, tex: tex} do
      conn =
        conn
        |> put_req_header("content-type", "application/json")
        |> put("/api/textures/#{tex.id}", Jason.encode!(%{texture: %{resolution: "8k"}}))

      assert %{"data" => %{"resolution" => "8k", "map" => "earth_2k_color.jpg"}} =
               conn |> json_response(200) |> assert_spec("TextureResponse")
    end

    test "DELETE removes it", %{conn: conn, tex: tex} do
      assert conn |> delete("/api/textures/#{tex.id}") |> response(204)
      assert_error_sent 404, fn -> get(build_conn(), "/api/textures/#{tex.id}") end
    end
  end
end
