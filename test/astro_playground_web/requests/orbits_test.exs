defmodule AstroPlaygroundWeb.Requests.OrbitsTest do
  use AstroPlaygroundWeb.ConnCase, async: true

  setup do
    bary = barycenter()
    earth = object()
    texture(earth)
    moon = object(name: "Luna", spice_id: 301, spice_name: "MOON", type: "satellite")
    orbit(bary, earth)
    orbit(bary, moon)
    %{bary: bary, earth: earth, moon: moon}
  end

  describe "GET /api/objects/:id/orbiting" do
    test "lists the bodies orbiting a barycenter, each expanded", %{conn: conn, bary: bary} do
      body = conn |> get("/api/objects/#{bary.id}/orbiting") |> json_response(200) |> assert_spec("OrbitingResponse")

      assert body["data"] |> Enum.map(& &1["orbiting"]["name"]) |> Enum.sort() == ["Earth", "Luna"]
      assert Enum.all?(body["data"], &(&1["barycenter_id"] == bary.id))

      earth = Enum.find(body["data"], &(&1["orbiting"]["name"] == "Earth"))
      assert earth["orbiting"]["texture"]["map"] == "earth_2k_color.jpg"
    end

    test "is empty for a body nothing orbits", %{conn: conn, moon: moon} do
      assert %{"data" => []} = conn |> get("/api/objects/#{moon.id}/orbiting") |> json_response(200)
    end
  end

  describe "GET /api/objects/:id/orbits" do
    test "lists the barycenters a body orbits, each expanded", %{conn: conn, earth: earth, bary: bary} do
      body = conn |> get("/api/objects/#{earth.id}/orbits") |> json_response(200)

      assert [%{"orbiting_id" => orbiting_id, "barycenter" => %{"id" => bary_id, "type" => "barycenter"}}] =
               body["data"]

      assert orbiting_id == earth.id
      assert bary_id == bary.id
    end
  end
end
