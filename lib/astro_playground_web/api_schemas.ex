defmodule AstroPlaygroundWeb.Schemas do
  @moduledoc """
  OpenAPI schema definitions for the JSON API (issue #2).

  Each nested module is an `OpenApiSpex.Schema` describing a request or response
  body. Controllers reference these from their `operation` specs; the SwaggerUI
  at `/api/docs` renders them and drives live "Try it out" requests.

  Some endpoints pass SPICE/Python output through with minimal shaping
  (`orientation`, `get_state`); those are typed loosely on purpose, with the
  known fields documented and additional properties allowed.
  """

  defmodule Texture do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "Texture",
      description: "A surface map plus its provenance. Non-map columns are null when unused.",
      type: :object,
      properties: %{
        id: %Schema{type: :integer},
        spice_object_id: %Schema{type: :integer},
        map: %Schema{type: :string, nullable: true, description: "Colour map filename under /images", example: "titan_1k_grayscale.jpg"},
        normal: %Schema{type: :string, nullable: true},
        bump: %Schema{type: :string, nullable: true},
        displacement: %Schema{type: :string, nullable: true},
        emissive: %Schema{type: :string, nullable: true},
        ambient_occlusion: %Schema{type: :string, nullable: true},
        specular: %Schema{type: :string, nullable: true, description: "Specular mask (white = shiny, e.g. ocean), for the sun glint"},
        clouds: %Schema{type: :string, nullable: true, description: "Cloud map (white = cloud), drawn on its own slightly larger sphere"},
        rings: %Schema{type: :string, nullable: true, description: "Ring system's radial profile (colour + alpha, inner edge on the left), drawn on a flat annulus in the equatorial plane"},
        fidelity: %Schema{type: :string, enum: ["real", "partial", "synthetic"], description: "How faithful the map is to the real body"},
        source: %Schema{type: :string, nullable: true},
        source_url: %Schema{type: :string, nullable: true},
        license: %Schema{type: :string, nullable: true},
        attribution: %Schema{type: :string, nullable: true},
        resolution: %Schema{type: :string, nullable: true, example: "2048x1024"}
      }
    })
  end

  defmodule SpiceObject do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "SpiceObject",
      description: "A solar-system body or barycenter.",
      type: :object,
      properties: %{
        id: %Schema{type: :integer, description: "Database id (used in routes)", example: 37},
        name: %Schema{type: :string, example: "Titan"},
        type: %Schema{type: :string, enum: ["star", "planet", "dwarf_planet", "satellite", "barycenter"]},
        spice_id: %Schema{type: :integer, description: "NAIF SPICE id", example: 606},
        spice_name: %Schema{type: :string, example: "Titan"},
        texture: %Schema{type: :object, nullable: true, description: "The body's texture, or null. See Texture."}
      }
    })
  end

  defmodule ObjectsResponse do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema
    alias AstroPlaygroundWeb.Schemas.SpiceObject

    OpenApiSpex.schema(%{
      title: "ObjectsResponse",
      type: :object,
      properties: %{data: %Schema{type: :array, items: SpiceObject}},
      required: [:data]
    })
  end

  defmodule ObjectResponse do
    @moduledoc false
    require OpenApiSpex
    alias AstroPlaygroundWeb.Schemas.SpiceObject

    OpenApiSpex.schema(%{
      title: "ObjectResponse",
      type: :object,
      properties: %{data: SpiceObject},
      required: [:data]
    })
  end

  defmodule TexturesResponse do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema
    alias AstroPlaygroundWeb.Schemas.Texture

    OpenApiSpex.schema(%{
      title: "TexturesResponse",
      type: :object,
      properties: %{data: %Schema{type: :array, items: Texture}},
      required: [:data]
    })
  end

  defmodule TextureResponse do
    @moduledoc false
    require OpenApiSpex
    alias AstroPlaygroundWeb.Schemas.Texture

    OpenApiSpex.schema(%{
      title: "TextureResponse",
      type: :object,
      properties: %{data: Texture},
      required: [:data]
    })
  end

  defmodule TextureParams do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "TextureParams",
      description: "Create/update body. On create, `map` and `spice_object_id` are required; on update, send only the fields to change.",
      type: :object,
      required: [:texture],
      properties: %{
        texture: %Schema{
          type: :object,
          properties: %{
            spice_object_id: %Schema{type: :integer, description: "Database id of the body this texture belongs to"},
            map: %Schema{type: :string, description: "Colour map filename under /images"},
            emissive: %Schema{type: :string}, normal: %Schema{type: :string}, bump: %Schema{type: :string},
            displacement: %Schema{type: :string}, ambient_occlusion: %Schema{type: :string},
            specular: %Schema{type: :string}, clouds: %Schema{type: :string}, rings: %Schema{type: :string},
            fidelity: %Schema{type: :string, enum: ["real", "partial", "synthetic"]},
            source: %Schema{type: :string}, source_url: %Schema{type: :string},
            license: %Schema{type: :string}, attribution: %Schema{type: :string}, resolution: %Schema{type: :string}
          }
        }
      },
      example: %{"texture" => %{"spice_object_id" => 14, "map" => "earth_2k_color.jpg", "fidelity" => "real"}}
    })
  end

  defmodule ChangesetErrors do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "ChangesetErrors",
      description: "Validation errors, keyed by field (422).",
      type: :object,
      required: [:errors],
      properties: %{errors: %Schema{type: :object, additionalProperties: %Schema{type: :array, items: %Schema{type: :string}}}},
      example: %{"errors" => %{"map" => ["can't be blank"]}}
    })
  end

  defmodule Orbiting do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema
    alias AstroPlaygroundWeb.Schemas.SpiceObject

    OpenApiSpex.schema(%{
      title: "Orbiting",
      description: "An orbit edge with the orbiting body expanded.",
      type: :object,
      properties: %{
        id: %Schema{type: :integer, description: "Orbit id"},
        barycenter_id: %Schema{type: :integer},
        orbiting: SpiceObject
      }
    })
  end

  defmodule OrbitingResponse do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema
    alias AstroPlaygroundWeb.Schemas.Orbiting

    OpenApiSpex.schema(%{
      title: "OrbitingResponse",
      type: :object,
      properties: %{data: %Schema{type: :array, items: Orbiting}},
      required: [:data]
    })
  end

  defmodule SizeAndShape do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "SizeAndShape",
      description: "Radii (km) and gravitational parameter for a body. radii_measured is false when RADII were missing and a nominal placeholder was used; mu is 0 when GM is unknown.",
      type: :object,
      properties: %{
        spice_id: %Schema{type: :integer, example: 606},
        equatorial_radius_large: %Schema{type: :number, description: "km"},
        equatorial_radius_small: %Schema{type: :number, description: "km"},
        polar_radius: %Schema{type: :number, description: "km"},
        mu: %Schema{type: :number, description: "GM, km^3/s^2 (0 if unknown)"},
        radii_measured: %Schema{type: :boolean}
      },
      additionalProperties: true
    })
  end

  defmodule Orientation do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "Orientation",
      description: "Real body orientation (spin axis / prime meridian / rotation) at the default epoch in ECLIPJ2000, computed from SPICE. Fields pass through from the Python layer; additional properties may appear.",
      type: :object,
      additionalProperties: true
    })
  end

  defmodule OrientationError do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "OrientationError",
      description: "Returned instead of an Orientation when it can't be computed. `no_orientation_data` (404): the body has no orientation model in the loaded kernels (no PCK rotation constants / prime meridian). `orientation_failed` (500): any other SPICE failure.",
      type: :object,
      properties: %{
        error: %Schema{type: :string, enum: ["no_orientation_data", "orientation_failed"]},
        message: %Schema{type: :string},
        spice_id: %Schema{type: :integer, description: "NAIF id of the body"},
        body: %Schema{type: :integer, description: "NAIF id SPICE resolved (404 only)"},
        spice_error: %Schema{type: :string, description: "SPICE short error, e.g. SPICE(FRAMEDATANOTFOUND) (404 only)"}
      },
      required: [:error, :message],
      example: %{
        "error" => "no_orientation_data",
        "message" => "no orientation data for this body",
        "body" => 802,
        "spice_id" => 802,
        "spice_error" => "SPICE(FRAMEDATANOTFOUND)"
      }
    })
  end

  defmodule TrajectoryRequest do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "TrajectoryRequest",
      description: "Sample a body's trajectory relative to an observer over a time window. Use a barycenter as observer for physically correct orbits.",
      type: :object,
      required: [:observer, :target, :start, :stop],
      properties: %{
        observer: %Schema{type: :string, description: "Observing body/barycenter (NAIF id or name)", example: "6"},
        target: %Schema{type: :string, description: "Orbiting body (NAIF id or name)", example: "606"},
        start: %Schema{type: :string, description: "UTC start", example: "2026-01-01T00:00:00"},
        stop: %Schema{type: :string, description: "UTC stop", example: "2026-02-10T00:00:00"},
        steps: %Schema{type: :integer, default: 200, description: "Number of samples"},
        frame: %Schema{type: :string, default: "ECLIPJ2000", description: "Reference frame"},
        close: %Schema{type: :boolean, default: true, description: "Trim to exactly one revolution for a clean loop"},
        clamp: %Schema{
          type: :boolean,
          default: false,
          description: "Trim the window to the part the loaded kernels cover instead of failing; the response's `clamped` says whether it did. With no coverage at all, still a 422."
        }
      }
    })
  end

  defmodule Sample do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "Sample",
      description: "A state vector: position (km) and velocity (km/s) at an ephemeris time.",
      type: :object,
      properties: %{
        et: %Schema{type: :number}, x: %Schema{type: :number}, y: %Schema{type: :number}, z: %Schema{type: :number},
        vx: %Schema{type: :number}, vy: %Schema{type: :number}, vz: %Schema{type: :number}
      }
    })
  end

  defmodule TrajectoryResponse do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema
    alias AstroPlaygroundWeb.Schemas.Sample

    OpenApiSpex.schema(%{
      title: "TrajectoryResponse",
      type: :object,
      properties: %{
        observer: %Schema{type: :string},
        target: %Schema{type: :string},
        frame: %Schema{type: :string},
        abcorr: %Schema{type: :string},
        units: %Schema{type: :object, additionalProperties: true},
        count: %Schema{type: :integer},
        clamped: %Schema{type: :boolean, description: "True when `clamp` trimmed the window to the kernels' coverage"},
        samples: %Schema{type: :array, items: Sample}
      }
    })
  end

  defmodule GetStateRequest do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "GetStateRequest",
      description: "State vector of target relative to observer at a single instant. (Sending only `date` instead returns the ephemeris time for that UTC.)",
      type: :object,
      required: [:date],
      properties: %{
        date: %Schema{type: :string, example: "2026-01-01T00:00:00"},
        target: %Schema{type: :string, example: "606"},
        observer: %Schema{type: :string, example: "6"},
        frame: %Schema{type: :string, example: "ECLIPJ2000"}
      }
    })
  end

  defmodule StateResponse do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "StateResponse",
      description: "State of `target` relative to `observer`: position (km) and velocity (km/s) in the requested frame.",
      type: :object,
      required: [:x, :y, :z, :dx, :dy, :dz],
      properties: %{
        x: %Schema{type: :number}, y: %Schema{type: :number}, z: %Schema{type: :number},
        dx: %Schema{type: :number}, dy: %Schema{type: :number}, dz: %Schema{type: :number}
      },
      example: %{"x" => -26_165_405.1, "y" => 144_756_872.4, "z" => -6_789.2, "dx" => -29.78, "dy" => -5.43, "dz" => 0.0004}
    })
  end

  defmodule EtResponse do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "EtResponse",
      description: "Ephemeris time (TDB seconds past J2000) for a UTC date.",
      type: :object,
      required: [:given, :et],
      properties: %{given: %Schema{type: :string}, et: %Schema{type: :number}},
      example: %{"given" => "2026-01-01T00:00:00", "et" => 820_497_669.18392}
    })
  end

  defmodule SpiceError do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "SpiceError",
      description: "SPICE couldn't compute the answer for this input, e.g. an unknown body or no ephemeris coverage for the time window (422).",
      type: :object,
      required: [:error, :message],
      properties: %{
        error: %Schema{type: :string, enum: ["spice_error"]},
        message: %Schema{type: :string},
        spice_error: %Schema{type: :string, description: "SPICE short error, e.g. SPICE(IDCODENOTFOUND)"}
      },
      example: %{"error" => "spice_error", "message" => "The target, 999999, is not a recognized name...", "spice_error" => "SPICE(IDCODENOTFOUND)"}
    })
  end

  defmodule IdentifyResponse do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "IdentifyResponse",
      type: :object,
      properties: %{
        query: %Schema{type: :string},
        result: %Schema{nullable: true, description: "Resolved name or NAIF code; null if not found"}
      }
    })
  end

  defmodule HomeManifest do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "HomeManifest",
      description: "Precomputed grouping + renderability for the home page (see `mix astro.manifest`). Systems are grouped by barycenter; status is ok/lone/empty.",
      type: :object,
      properties: %{
        epoch: %Schema{type: :string},
        systems: %Schema{type: :array, items: %Schema{type: :object, additionalProperties: true}},
        ungrouped: %Schema{type: :array, items: %Schema{type: :object, additionalProperties: true}}
      },
      additionalProperties: true
    })
  end
  defmodule Preferences do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "Preferences",
      description: "App settings (#30). `values` are the effective settings; `saved` holds only the user's overrides; `schema` declares each setting (type: number, boolean or choice; default; min/max/step and an optional log `scale` for numbers; options for choices; label, group, help) from priv/preferences.defaults.json.",
      type: :object,
      required: [:values, :saved, :schema],
      properties: %{
        values: %Schema{type: :object, additionalProperties: true, example: %{"time_scale" => 1, "sun_compression" => 0.25}},
        saved: %Schema{type: :object, additionalProperties: true, example: %{"sun_compression" => 0.4}},
        schema: %Schema{
          type: :object,
          additionalProperties: %Schema{
            type: :object,
            required: [:type, :default, :label],
            properties: %{
              type: %Schema{type: :string, enum: ["number", "boolean", "choice"]},
              default: %Schema{oneOf: [%Schema{type: :number}, %Schema{type: :boolean}, %Schema{type: :string}]},
              options: %Schema{type: :array, items: %Schema{type: :string}, description: "The allowed values of a choice setting."},
              min: %Schema{type: :number},
              max: %Schema{type: :number},
              step: %Schema{type: :number},
              scale: %Schema{type: :string, enum: ["linear", "log"], description: "How the dialog's slider maps to the value (default linear)."},
              label: %Schema{type: :string},
              group: %Schema{type: :string},
              help: %Schema{type: :string}
            }
          }
        }
      }
    })
  end

  defmodule PreferencesUpdate do
    @moduledoc false
    require OpenApiSpex
    alias OpenApiSpex.Schema

    OpenApiSpex.schema(%{
      title: "PreferencesUpdate",
      description: "Settings to save, as setting => value. Unlisted settings keep their current value.",
      type: :object,
      required: [:values],
      properties: %{
        values: %Schema{type: :object, additionalProperties: true, example: %{"sun_compression" => 0.4}}
      }
    })
  end
end
