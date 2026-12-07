# Shared runner for the JSON CLI scripts that Elixir shells out to
# (AstroPlayground.Spicey). The output contract:
#
#   exit 0  stdout is the JSON result
#   exit 3  SPICE could not compute it (unknown body, no ephemeris coverage,
#           missing kernel data). stdout is a JSON error:
#             {"error": "spice_error", "message": ..., "spice_error": "SPICE(...)"}
#           Elixir maps this to a 4xx, not a 500.
#   other   an unexpected failure (traceback on stderr) -> 500
import json
import sys

import spiceypy
from spiceypy.utils.support_types import SpiceyError

from meta_kernel import load as load_mk, unload as unload_mk

EXIT_SPICE_ERROR = 3


def run(compute, meta_kernel_name='meta_kernel'):
  load_mk( meta_kernel_name )
  try:
    data = compute()
    status = 0
  except SpiceyError as e:
    spiceypy.reset()
    short = getattr(e, 'short', '') or ''
    data = {
      'error': 'spice_error',
      'message': (getattr(e, 'long', '') or str(e)).strip()[:500],
      'spice_error': short,
    }
    status = EXIT_SPICE_ERROR
  finally:
    unload_mk( meta_kernel_name )

  print( json.dumps(data) )
  sys.exit( status )
