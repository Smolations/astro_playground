defmodule AstroPlaygroundWeb.TextureController do
  use AstroPlaygroundWeb, :controller
  use OpenApiSpex.ControllerSpecs

  alias AstroPlayground.Textures
  alias AstroPlayground.Textures.Texture
  alias AstroPlaygroundWeb.Schemas

  action_fallback AstroPlaygroundWeb.FallbackController

  tags ["Objects"]

  operation :index,
    summary: "Textures for a body",
    description: "Under /objects/{spice_object_id}/textures, the textures for that body (the bare /textures lists all).",
    parameters: [spice_object_id: [in: :path, description: "Database id of the body", type: :integer, required: true, example: 37]],
    responses: [ok: {"Textures", "application/json", Schemas.TexturesResponse}]

  # /objects/:spice_object_id/textures — textures connected to a body.
  def index(conn, %{"spice_object_id" => body_id}) do
    textures = Textures.find_textures(body_id)
    render(conn, "index.json", textures: textures)
  end

  def index(conn, _params) do
    textures = Textures.list_textures()
    render(conn, "index.json", textures: textures)
  end

  @id_param [id: [in: :path, description: "Texture database id", type: :integer, required: true, example: 8]]

  operation :create,
    summary: "Create a texture",
    request_body: {"Texture", "application/json", Schemas.TextureParams},
    responses: [
      created: {"Created (Location header points at it)", "application/json", Schemas.TextureResponse},
      unprocessable_entity: {"Validation errors", "application/json", Schemas.ChangesetErrors}
    ]

  def create(conn, %{"texture" => texture_params}) do
    with {:ok, %Texture{} = texture} <- Textures.create_texture(texture_params) do
      conn
      |> put_status(:created)
      |> put_resp_header("location", texture_path(conn, :show, texture))
      |> render("show.json", texture: texture)
    end
  end

  operation :show,
    summary: "Get one texture",
    parameters: @id_param,
    responses: [ok: {"Texture", "application/json", Schemas.TextureResponse}]

  def show(conn, %{"id" => id}) do
    texture = Textures.get_texture!(id)
    render(conn, "show.json", texture: texture)
  end

  operation :update,
    summary: "Update a texture",
    parameters: @id_param,
    request_body: {"Fields to change", "application/json", Schemas.TextureParams},
    responses: [
      ok: {"Updated texture", "application/json", Schemas.TextureResponse},
      unprocessable_entity: {"Validation errors", "application/json", Schemas.ChangesetErrors}
    ]

  def update(conn, %{"id" => id, "texture" => texture_params}) do
    texture = Textures.get_texture!(id)

    with {:ok, %Texture{} = texture} <- Textures.update_texture(texture, texture_params) do
      render(conn, "show.json", texture: texture)
    end
  end

  operation :delete,
    summary: "Delete a texture",
    parameters: @id_param,
    responses: [no_content: "Deleted"]

  def delete(conn, %{"id" => id}) do
    texture = Textures.get_texture!(id)
    with {:ok, %Texture{}} <- Textures.delete_texture(texture) do
      send_resp(conn, :no_content, "")
    end
  end
end
