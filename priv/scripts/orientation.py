import argparse
import json
import sys

import mod_dir
import naif
from meta_kernel import load as load_mk, unload as unload_mk

epi = '\n'.join([
  'Outputs JSON with the body orientation in the given frame:',
  '  pole            north/spin-axis direction (unit vector)',
  '  prime_meridian  reference direction fixing rotational phase',
  '  rotation_deg_per_day   spin rate; sign is prograde(+)/retrograde(-)',
  '  obliquity_to_frame_deg axial tilt vs the frame normal',
  '',
  'If the body has no orientation data in the loaded kernels, prints',
  '{"error": "no_orientation_data", "message", "body", "spice_error"} and',
  'exits with status 3 instead.',
])

parser = argparse.ArgumentParser(
  formatter_class=argparse.RawDescriptionHelpFormatter,
  description='Get real body orientation (axial tilt + rotation) via SPICE.',
  epilog=epi,
)
parser.add_argument('id', help='the SPICE id (or name) of the target body')
parser.add_argument('--date', default='2026-01-01T00:00:00', help='UTC epoch')
parser.add_argument('--frame', default='ECLIPJ2000', help='reference frame')

args = parser.parse_args()

meta_kernel_name = 'meta_kernel'

# Distinct from 1 (uncaught error) and 2 (argparse usage error), so the caller
# can map "this body has no orientation model" to a 404 rather than a 500.
EXIT_NO_DATA = 3


def orientation():
    load_mk( meta_kernel_name )

    try:
        data = naif.pole_orientation( args.id, args.date, args.frame )
        status = 0
    except naif.NoOrientationData as e:
        data = {
            'error': 'no_orientation_data',
            'message': 'no orientation data for this body',
            'body': e.code,
            'spice_error': e.spice_error,
        }
        status = EXIT_NO_DATA
    finally:
        unload_mk( meta_kernel_name )

    print( json.dumps(data) )
    sys.exit( status )


if __name__ == '__main__':
    orientation()
