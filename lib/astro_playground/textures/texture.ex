defmodule AstroPlayground.Textures.Texture do
  use Ecto.Schema
  import Ecto.Changeset

  alias AstroPlayground.EctoEnums.TextureFidelityEnum


  schema "textures" do
    field :ambient_occlusion, :string
    field :bump, :string
    field :displacement, :string
    field :emissive, :string
    field :map, :string
    field :normal, :string
    # Earth's ocean mask (sun glint) and cloud layer (#28 item 4).
    field :specular, :string
    field :clouds, :string
    # A ring system's radial profile (Saturn).
    field :rings, :string

    # Provenance — see AddProvenanceToTextures migration.
    field :fidelity, TextureFidelityEnum
    field :source, :string
    field :source_url, :string
    field :license, :string
    field :attribution, :string
    field :resolution, :string

    belongs_to :spice_object, AstroPlayground.SpiceObjects.SpiceObject

    timestamps()
  end

  @doc false
  def changeset(texture, attrs) do
    texture
    |> cast(attrs, [
      :ambient_occlusion,
      :bump,
      :displacement,
      :emissive,
      :map,
      :normal,
      :specular,
      :clouds,
      :rings,
      :fidelity,
      :source,
      :source_url,
      :license,
      :attribution,
      :resolution,
      :spice_object_id
    ])
    # The column is NOT NULL: a texture always belongs to a body. Without this
    # cast, POST /api/textures could never succeed (a DB error, i.e. a 500).
    |> validate_required([:map, :spice_object_id])
    |> foreign_key_constraint(:spice_object_id)
  end
end
