defmodule AstroPlaygroundWeb.Requests.ObjectsTest do
  use AstroPlaygroundWeb.ConnCase, async: true

  setup do
    earth = object()
    texture(earth)
    titan = object(name: "Titan", spice_id: 606, spice_name: "TITAN", type: "satellite")
    bary = barycenter()
    %{earth: earth, titan: titan, bary: bary}
  end

  describe "GET /api/objects" do
    test "lists every object, each with its texture (or null)", %{conn: conn} do
      body = conn |> get("/api/objects") |> json_response(200) |> assert_spec("ObjectsResponse")

      assert body["data"] |> Enum.map(& &1["name"]) |> Enum.sort() ==
               ["Earth", "Earth Barycenter", "Titan"]

      earth = Enum.find(body["data"], &(&1["name"] == "Earth"))
      assert earth["texture"]["map"] == "earth_2k_color.jpg"
      assert Enum.find(body["data"], &(&1["name"] == "Titan"))["texture"] == nil
    end

    test "?type= filters by type", %{conn: conn} do
      body = conn |> get("/api/objects?type=satellite") |> json_response(200) |> assert_spec("ObjectsResponse")
      assert [%{"name" => "Titan", "type" => "satellite", "spice_id" => 606}] = body["data"]
    end

    test "?spice_name= is a case-insensitive partial match", %{conn: conn} do
      body = conn |> get("/api/objects?spice_name=earth") |> json_response(200) |> assert_spec("ObjectsResponse")
      assert body["data"] |> Enum.map(& &1["name"]) |> Enum.sort() == ["Earth", "Earth Barycenter"]
    end

    test "?spice_id= filters by NAIF id", %{conn: conn} do
      body = conn |> get("/api/objects?spice_id=606") |> json_response(200) |> assert_spec("ObjectsResponse")
      assert [%{"name" => "Titan"}] = body["data"]
    end
  end

  describe "GET /api/objects/:id" do
    test "returns one object with its texture", %{conn: conn, earth: earth} do
      body = conn |> get("/api/objects/#{earth.id}") |> json_response(200) |> assert_spec("ObjectResponse")

      assert %{"id" => id, "name" => "Earth", "type" => "planet", "spice_id" => 399, "spice_name" => "EARTH"} =
               body["data"]

      assert id == earth.id
      assert body["data"]["texture"]["license"] == "CC BY 4.0"
    end

    test "404s for an unknown id", %{conn: conn} do
      assert_error_sent 404, fn -> get(conn, "/api/objects/999999") end
    end
  end
end
